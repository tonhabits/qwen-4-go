#!/usr/bin/env node
/**
 * qwen-4-go :: catalog check
 *
 * Verifies every catalog entry against the mount: does the repo exist, does
 * the GGUF file resolve, what is its size, does it answer Range requests.
 * Read-only. Writes data/catalog-check.json.
 *
 * Usage: node scripts/catalog-check.mjs [--port 8787]
 */
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const ROOT = path.resolve(__dirname, "..");
const PORT = Number(process.argv[process.argv.indexOf("--port") + 1] || 8787);
const BASE = `http://127.0.0.1:${PORT}/mount`;

const catalog = JSON.parse(fs.readFileSync(path.join(ROOT, "catalog.json"), "utf8"));

async function head(url) {
  const r = await fetch(url, { method: "HEAD" });
  return {
    status: r.status,
    size: Number(r.headers.get("content-length") || 0),
    ranges: (r.headers.get("accept-ranges") || "").toLowerCase().includes("bytes"),
    etag: r.headers.get("etag") || null,
  };
}

async function rangeProbe(url) {
  const r = await fetch(url, { headers: { Range: "bytes=0-3" } });
  const buf = Buffer.from(await r.arrayBuffer());
  return { status: r.status, magic: buf.toString("latin1") };
}

async function checkVariant(v) {
  const out = { id: v.id, repo: v.repo, ok: false, files: {}, error: null };
  try {
    // repo metadata
    const meta = await fetch(`https://huggingface.co/api/models/${v.repo}`);
    if (!meta.ok) throw new Error(`repo HTTP ${meta.status}`);
    const m = await meta.json();
    out.gated = m.gated;
    out.license = (m.tags || []).find((t) => t.startsWith("license:")) || null;

    // find a quant file
    const tree = await (await fetch(`https://huggingface.co/api/models/${v.repo}/tree/main?recursive=true`)).json();
    const ggufs = tree.filter((e) => e.type === "file" && e.path.toLowerCase().endsWith(".gguf"));
    const shard = ggufs.find((e) => /Q2_K_XL.*00001-of-00002/i.test(e.path)) || ggufs.find((e) => /Q2_K_XL/i.test(e.path)) || ggufs[0];
    const mmproj = ggufs.find((e) => /mmproj/i.test(e.path));
    out.files.gguf = shard ? shard.path : null;
    out.files.mmproj = mmproj ? mmproj.path : null;
    out.files.ggufCount = ggufs.length;

    if (shard) {
      const u = `${BASE}/${v.repo}/resolve/main/${shard.path}`;
      const h = await head(u);
      const rp = await rangeProbe(u);
      out.files.ggufHead = h;
      out.files.ggufMagic = rp.magic;
      out.ok = h.status === 200 && rp.status === 206 && rp.magic === "GGUF";
    }
  } catch (e) {
    out.error = String(e && e.message || e);
  }
  return out;
}

async function main() {
  const results = [];
  for (const v of catalog.variants) {
    const r = await checkVariant(v);
    results.push(r);
    console.log(`${r.ok ? "OK  " : "FAIL"} ${v.id}  ${r.files.gguf || r.error || ""}`);
  }
  const out = { checkedAt: new Date().toISOString(), port: PORT, results };
  fs.mkdirSync(path.join(ROOT, "data"), { recursive: true });
  fs.writeFileSync(path.join(ROOT, "data", "catalog-check.json"), JSON.stringify(out, null, 2));
  console.log("wrote data/catalog-check.json");
}

main().catch((e) => {
  console.error(e);
  process.exit(1);
});
