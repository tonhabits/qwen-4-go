// qwen-4-go :: patch-runtime
// Makes the vendored Qwen4 WebGPU runtime mount-agnostic so the model can be
// served from a local mount (or any mirror) instead of huggingface.co.
//
// Two edits, both idempotent:
//   1. `gf` base URL becomes overridable via globalThis.__QWEN4GO_HF__
//   2. `Tv()` only attaches the HF bearer token when talking to real huggingface.co
//
// Usage: node scripts/patch-runtime.cjs
const fs = require("fs");
const path = require("path");

const target = path.join(__dirname, "..", "web", "Qwen4MoeForConditionalGeneration.js");

const EDITS = [
  {
    name: "gf-base-url",
    from: 'var gf="https://huggingface.co";',
    to: 'var gf=globalThis.__QWEN4GO_HF__||"https://huggingface.co";',
  },
  {
    name: "Tv-origin-guard",
    from: 'function Tv(e){try{return new URL(e).origin===gf}catch{return!1}}',
    to: 'function Tv(e){try{return gf==="https://huggingface.co"&&new URL(e).origin===gf}catch{return!1}}',
  },
];

function main() {
  if (!fs.existsSync(target)) {
    console.error("runtime not found: " + target);
    process.exit(1);
  }
  let text = fs.readFileSync(target, "utf8");
  const before = text.length;
  let changed = 0;

  for (const edit of EDITS) {
    if (text.includes(edit.to)) {
      console.log("already patched: " + edit.name);
      continue;
    }
    if (!text.includes(edit.from)) {
      console.error("anchor missing: " + edit.name + " (runtime version changed?)");
      process.exit(1);
    }
    text = text.replace(edit.from, edit.to);
    changed++;
    console.log("patched: " + edit.name);
  }

  if (changed > 0) {
    fs.writeFileSync(target, text, "utf8");
    console.log("wrote " + target + " (" + before + " -> " + text.length + " chars)");
  } else {
    console.log("nothing to do");
  }
}

main();
