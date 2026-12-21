#!/usr/bin/env node
/**
 * qwen-4-go :: mount throughput benchmark
 *
 * Measures how fast the local mount can feed GGUF ranges, single stream vs
 * parallel. This is the cold-load bottleneck: the runtime reads weights in
 * 4 MB ranges, so the mount's aggregate throughput sets load time.
 *
 * Usage: node scripts/bench-mount.mjs [--port 8787] [--repo <repo>] [--file <path>]
 */
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const ROOT = path.resolve(__dirname, "..");

const argv = process.argv.slice(2);
const val = (f, d) => {
  const i = argv.indexOf(f);
  return i >= 0 ? argv[i + 1] : d;
};

const PORT = Number(val("--port", 8787));
const REPO = val("--repo", "unsloth/Qwen4-35B-A3B-GGUF");
const FILE = val("--file", "UD-Q2_K_XL/Qwen4-35B-A3B-UD-Q2_K_XL-00001-of-00002.gguf");
const URL = `http://127.0.0.1:${PORT}/mount/${REPO}/resolve/main/${FILE}`;

async function streamRange(start, len) {
  const r = await fetch(URL, { headers: { Range: `bytes=${start}-${start + len - 1}` } });
  if (r.status !== 206) throw new Error(`range ${start} -> HTTP ${r.status}`);
  let n = 0;
  for await (const c of r.body) n += c.length;
  return n;
}

async function bench(parallel, chunkBytes) {
  const t0 = Date.now();
  const jobs = Array.from({ length: parallel }, (_, i) => streamRange(i * chunkBytes, chunkBytes));
  const got = await Promise.all(jobs);
  const dt = (Date.now() - t0) / 1000;
  const total = got.reduce((a, b) => a + b, 0);
  return { parallel, chunkBytes, total, seconds: Number(dt.toFixed(2)), mbps: Number((total / 1048576 / dt).toFixed(2)) };
}

async function main() {
  const results = [];
  // single stream, 16 MB
  results.push(await bench(1, 16 * 1024 * 1024));
  // 4 x 8 MB
  results.push(await bench(4, 8 * 1024 * 1024));
  // 8 x 4 MB
  results.push(await bench(8, 4 * 1024 * 1024));

  const best = results.reduce((a, b) => (b.mbps > a.mbps ? b : a));
  const modelBytes = 28.09 * 1024 * 1024 * 1024;
  const etaMinutes = Number((modelBytes / 1048576 / best.mbps / 60).toFixed(1));

  const out = {
    checkedAt: new Date().toISOString(),
    url: URL,
    results,
    best,
    coldLoadEtaMinutesAtBest: etaMinutes,
  };

  fs.mkdirSync(path.join(ROOT, "data"), { recursive: true });
  fs.writeFileSync(path.join(ROOT, "data", "mount-bench.json"), JSON.stringify(out, null, 2));

  for (const r of results) {
    console.log(`parallel=${r.parallel} chunk=${(r.chunkBytes / 1048576).toFixed(0)}MB  ${r.mbps} MB/s  (${r.seconds}s)`);
  }
  console.log(`best: ${best.mbps} MB/s  -> 28.09 GB cold load ~ ${etaMinutes} min`);
  console.log("wrote data/mount-bench.json");
}

main().catch((e) => {
  console.error(e);
  process.exit(1);
});
