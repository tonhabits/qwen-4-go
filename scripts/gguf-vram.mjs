// Compute the real GPU weight footprint from the GGUF tensor table.
// The runtime skips MTP blocks (unreadTensors) and keeps the PLE n-gram table
// local (rowTables -> OPFS), so those never go to VRAM.
// Usage: node scripts/gguf-vram.mjs
const URL =
  process.argv[2] ||
  "http://127.0.0.1:8787/mount/unsloth/Qwen4-35B-A3B-GGUF/resolve/main/UD-Q2_K_XL/Qwen4-35B-A3B-UD-Q2_K_XL-00001-of-00002.gguf";

// GGML type -> bytes per element (block-based)
const TYPE_BYTES = {
  0: [1, 4],   // F32
  1: [1, 2],   // F16
  2: [32, 18], // Q4_0
  3: [32, 20], // Q4_1
  6: [32, 22], // Q5_0
  7: [32, 24], // Q5_1
  8: [32, 34], // Q8_0
  9: [32, 36], // Q8_1
  10: [256, 84],  // Q2_K
  11: [256, 110], // Q3_K
  12: [256, 144], // Q4_K
  13: [256, 176], // Q5_K
  14: [256, 210], // Q6_K
  15: [256, 292], // Q8_K
  16: [256, 66],  // IQ2_XXS
  17: [256, 74],  // IQ2_XS
  18: [256, 110], // IQ3_XXS
  19: [256, 50],  // IQ1_S
  20: [32, 18],   // IQ4_NL
  21: [256, 82],  // IQ3_S
  22: [256, 98],  // IQ2_S
  23: [256, 110], // IQ4_XS
  24: [1, 1],     // I8
  25: [1, 2],     // I16
  26: [1, 4],     // I32
  27: [1, 8],     // I64
  28: [1, 8],     // F64
  29: [256, 56],  // IQ1_M
  30: [32, 34],   // BF16
  39: [32, 17],   // MXFP4 (approx)
};

class Reader {
  constructor(buf) { this.b = buf; this.o = 0; }
  u8() { return this.b[this.o++]; }
  u16() { const v = this.b.readUInt16LE(this.o); this.o += 2; return v; }
  u32() { const v = this.b.readUInt32LE(this.o); this.o += 4; return v; }
  u64() { const v = Number(this.b.readBigUInt64LE(this.o)); this.o += 8; return v; }
  i8() { const v = this.b.readInt8(this.o); this.o += 1; return v; }
  i16() { const v = this.b.readInt16LE(this.o); this.o += 2; return v; }
  i32() { const v = this.b.readInt32LE(this.o); this.o += 4; return v; }
  i64() { const v = Number(this.b.readBigInt64LE(this.o)); this.o += 8; return v; }
  f32() { const v = this.b.readFloatLE(this.o); this.o += 4; return v; }
  f64() { const v = this.b.readDoubleLE(this.o); this.o += 8; return v; }
  str() { const n = this.u64(); const s = this.b.toString("utf8", this.o, this.o + n); this.o += n; return s; }
  skip(type) {
    switch (type) {
      case 0: case 1: case 7: this.o += 1; break;
      case 2: case 3: this.o += 2; break;
      case 4: case 5: case 6: this.o += 4; break;
      case 10: case 11: case 12: this.o += 8; break;
      case 8: { const n = this.u64(); this.o += n; break; }
      case 9: { const t = this.u32(); const n = this.u64(); for (let i = 0; i < n; i++) this.skip(t); break; }
      default: throw new Error("unknown type " + type);
    }
  }
  value(type) {
    switch (type) {
      case 0: return this.u8();
      case 1: return this.i8();
      case 2: return this.u16();
      case 3: return this.i16();
      case 4: return this.u32();
      case 5: return this.i32();
      case 6: return this.f32();
      case 7: return !!this.u8();
      case 8: return this.str();
      case 10: return this.u64();
      case 11: return this.i64();
      case 12: return this.f64();
      case 9: { const t = this.u32(); const n = this.u64(); const a = []; for (let i = 0; i < n; i++) a.push(this.value(t)); return a; }
      default: throw new Error("unknown type " + type);
    }
  }
}

function tensorBytes(dims, type) {
  const n = dims.reduce((a, b) => a * b, 1);
  const [blk, bytes] = TYPE_BYTES[type] || [1, 4];
  return Math.ceil(n / blk) * bytes;
}

async function main() {
  const r = await fetch(URL, { headers: { Range: "bytes=0-16777215" } });
  const buf = Buffer.from(await r.arrayBuffer());
  const rd = new Reader(buf);
  rd.o = 4;
  const version = rd.u32();
  const nTensors = rd.u64();
  const nKV = rd.u64();

  const meta = {};
  for (let i = 0; i < nKV; i++) {
    const key = rd.str();
    const type = rd.u32();
    meta[key] = rd.value(type);
  }

  const nLayers = meta["qwen4exp.block_count"];

  let total = 0;
  let mtp = 0;
  let ple = 0;
  let main = 0;
  const byType = {};

  for (let i = 0; i < nTensors; i++) {
    const name = rd.str();
    const nDims = rd.u32();
    const dims = [];
    for (let d = 0; d < nDims; d++) dims.push(rd.u64());
    const type = rd.u32();
    rd.u64(); // offset
    const bytes = tensorBytes(dims, type);
    total += bytes;
    byType[type] = (byType[type] || 0) + bytes;

    // MTP blocks: blk.<n> where n >= block_count
    const m = /^blk\.(\d+)\./.exec(name);
    if (m && Number(m[1]) >= nLayers) mtp += bytes;
    else if (/ple_|ple\.|ple$|engram/i.test(name)) ple += bytes;
    else main += bytes;
  }

  const GB = (b) => (b / 1073741824).toFixed(2);
  console.log("layers:", nLayers, "tensors:", nTensors);
  console.log("total file tensors:", GB(total), "GB");
  console.log("  MTP blocks (skipped):", GB(mtp), "GB");
  console.log("  PLE/engram (kept local):", GB(ple), "GB");
  console.log("  main weights (to VRAM):", GB(main), "GB");
  console.log("\nby ggml type:");
  for (const [t, b] of Object.entries(byType).sort((a, b) => b[1] - a[1])) {
    console.log("  type", t, "=", GB(b), "GB");
  }
  console.log("\nVRAM estimate:");
  console.log("  main weights:", GB(main), "GB");
  console.log("  + KV @8k: 0.18 GB ->", (main / 1073741824 + 0.176).toFixed(2), "GB");
  console.log("  + KV @128k: 2.82 GB ->", (main / 1073741824 + 2.816).toFixed(2), "GB");
  console.log("  + KV @1M: 22.0 GB ->", (main / 1073741824 + 22.0).toFixed(2), "GB");
}

main().catch((e) => { console.error("ERR", e.message); process.exit(1); });
