// Read GGUF metadata from a remote file through the mount (range request),
// without downloading the whole file. Prints the keys we care about.
// Usage: node scripts/gguf-meta.mjs [url]
const URL =
  process.argv[2] ||
  "http://127.0.0.1:8787/mount/unsloth/Qwen4-35B-A3B-GGUF/resolve/main/UD-Q2_K_XL/Qwen4-35B-A3B-UD-Q2_K_XL-00001-of-00002.gguf";

const GGUF_TYPES = {
  0: "UINT8", 1: "INT8", 2: "UINT16", 3: "INT16", 4: "UINT32", 5: "INT32",
  6: "FLOAT32", 7: "BOOL", 8: "STRING", 9: "ARRAY", 10: "UINT64", 11: "INT64", 12: "FLOAT64",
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
      case 0: this.o += 1; break;
      case 1: this.o += 1; break;
      case 2: this.o += 2; break;
      case 3: this.o += 2; break;
      case 4: this.o += 4; break;
      case 5: this.o += 4; break;
      case 6: this.o += 4; break;
      case 7: this.o += 1; break;
      case 10: this.o += 8; break;
      case 11: this.o += 8; break;
      case 12: this.o += 8; break;
      case 8: { const n = this.u64(); this.o += n; break; }
      case 9: {
        const t = this.u32();
        const n = this.u64();
        for (let i = 0; i < n; i++) this.skip(t);
        break;
      }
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
      case 9: {
        const t = this.u32();
        const n = this.u64();
        const arr = [];
        for (let i = 0; i < n; i++) arr.push(this.value(t));
        return arr;
      }
      default: throw new Error("unknown type " + type);
    }
  }
}

async function main() {
  const r = await fetch(URL, { headers: { Range: "bytes=0-16777215" } });
  const buf = Buffer.from(await r.arrayBuffer());
  console.log("fetched", buf.length, "bytes, status", r.status);

  const rd = new Reader(buf);
  const magic = buf.toString("latin1", 0, 4);
  rd.o = 4;
  const version = rd.u32();
  const nTensors = rd.u64();
  const nKV = rd.u64();
  console.log("magic", magic, "version", version, "tensors", nTensors, "kv", nKV);

  const meta = {};
  for (let i = 0; i < nKV; i++) {
    const key = rd.str();
    const type = rd.u32();
    const val = rd.value(type);
    meta[key] = val;
  }

  const want = Object.keys(meta).filter((k) =>
    /(block_count|embedding_length|head_count|context_length|expert|vocab|rope|attention|feed_forward|layer|kv|ssm|moe)/i.test(k)
  );
  console.log("\n--- architecture keys ---");
  for (const k of want.sort()) {
    const v = meta[k];
    console.log(k, "=", Array.isArray(v) ? `[${v.length} items]` : v);
  }

  // arrays of interest
  console.log("\n--- arrays ---");
  for (const k of ["qwen4exp.attention.compress_ratios", "qwen4exp.attention.recurrent_layers", "qwen4exp.ple.head_vocab_sizes", "qwen4exp.ple.layer_multipliers", "qwen4exp.ple.layers"]) {
    const v = meta[k];
    if (Array.isArray(v)) console.log(k, "=", v.length > 50 ? `[${v.length} items] first: ${v.slice(0, 12).join(",")}` : JSON.stringify(v));
  }

  // KV cache estimate
  const blocks = meta["qwen4exp.block_count"];
  const interval = meta["qwen4exp.full_attention_interval"];
  const kvHeads = meta["qwen4exp.attention.head_count_kv"];
  const kLen = meta["qwen4exp.attention.key_length"];
  const vLen = meta["qwen4exp.attention.value_length"];
  const ctx = meta["qwen4exp.context_length"];
  const fullAttn = Math.ceil(blocks / interval);
  const bytesPerTokPerLayer = kvHeads * (kLen + vLen) * 2; // f16
  const kvBytes = fullAttn * bytesPerTokPerLayer * ctx;
  console.log("\n--- KV cache estimate ---");
  console.log("blocks", blocks, "full_attention_interval", interval, "-> full attention layers ~", fullAttn);
  console.log("kv heads", kvHeads, "k_len", kLen, "v_len", vLen, "-> bytes/token/layer", bytesPerTokPerLayer);
  console.log("at ctx", ctx, "->", (kvBytes / 1073741824).toFixed(2), "GB");
  console.log("at ctx 8192 ->", (fullAttn * bytesPerTokPerLayer * 8192 / 1048576).toFixed(1), "MB");

  // tensor names (first 40)
  console.log("\n--- tensors (first 40 of " + nTensors + ") ---");
  for (let i = 0; i < Math.min(nTensors, 40); i++) {
    const name = rd.str();
    const nDims = rd.u32();
    const dims = [];
    for (let d = 0; d < nDims; d++) dims.push(rd.u64());
    const type = rd.u32();
    const offset = rd.u64();
    console.log(name, dims.join("x"), "type", type, "off", offset);
  }
}

main().catch((e) => { console.error("ERR", e.message); process.exit(1); });
