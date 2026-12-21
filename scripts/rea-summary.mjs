// Summarize a REA JavaScript application analysis JSON without JSON.parse
// (the record can be >100 MB, too heavy for an 8 GB machine).
// Usage: node scripts/rea-summary.mjs <analysis.json>
import fs from "node:fs";

const file = process.argv[2];
if (!file) {
  console.error("usage: node scripts/rea-summary.mjs <analysis.json>");
  process.exit(1);
}

const text = fs.readFileSync(file, "utf8");

const count = (re) => (text.match(re) || []).length;

console.log("file:", file, "bytes:", text.length);

// evidence id
const ev = /"evidence_id"\s*:\s*"([^"]+)"/.exec(text);
console.log("evidence_id:", ev ? ev[1] : "?");

// node kinds
const kinds = {};
for (const m of text.matchAll(/"kind"\s*:\s*"([a-z-]+)"/g)) {
  kinds[m[1]] = (kinds[m[1]] || 0) + 1;
}
console.log("kind counts (raw occurrences):", JSON.stringify(kinds));

// javascript assets: path + bytes + parse_status
console.log("\njavascript assets:");
const assetRe = /"path"\s*:\s*"([^"]+)"\s*,\s*"bytes"\s*:\s*(\d+)\s*,\s*"inventory_artifact_id"[^}]*?"file_kind"\s*:\s*"([^"]+)"[^}]*?"parse_status"\s*:\s*"([^"]+)"/g;
const seenAssets = new Set();
for (const m of text.matchAll(assetRe)) {
  const key = m[1];
  if (seenAssets.has(key)) continue;
  seenAssets.add(key);
  console.log(`  - ${m[1]}  ${m[2]} bytes  kind=${m[3]}  parse=${m[4]}`);
}

// network endpoints: value + mechanism
console.log("\nnetwork endpoints (observed/inferred):");
const epRe = /"endpoint_kind"\s*:\s*"network"\s*,\s*"value"\s*:\s*"([^"]+)"\s*,\s*"mechanism"\s*:\s*"([^"]+)"/g;
const seenEp = new Set();
for (const m of text.matchAll(epRe)) {
  const key = m[1] + "|" + m[2];
  if (seenEp.has(key)) continue;
  seenEp.add(key);
  console.log(`  - ${m[1]}  [${m[2]}]`);
}

// unanalyzed inline script scopes
console.log("\nunanalyzed scopes:");
const limRe = /"limitation"\s*:\s*"([^"]+)"/g;
const seenLim = new Set();
for (const m of text.matchAll(limRe)) {
  if (seenLim.has(m[1])) continue;
  seenLim.add(m[1]);
  console.log("  -", m[1]);
}

console.log("\nintegrity_contradictions:", count(/"integrity_contradictions"\s*:\s*\[\s*\]/) ? "none (empty arrays present)" : "check");
