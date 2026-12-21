// Try from_pretrained in Node via Dawn, with a real fetch to the mount.
import { createRequire } from "node:module";
import path from "node:path";
import { fileURLToPath } from "node:url";

const require = createRequire(import.meta.url);
const { create, globals } = require("webgpu");
Object.assign(globalThis, globals);

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const RUNTIME = path.join(__dirname, "..", "web", "Qwen4MoeForConditionalGeneration.js");

const REPO = "unsloth/Qwen4-35B-A3B-GGUF";
const FILE = "UD-Q2_K_XL/Qwen4-35B-A3B-UD-Q2_K_XL-00001-of-00002.gguf";
const MMPROJ = "mmproj-F16.gguf";
const MOUNT = "http://127.0.0.1:8787/mount";

async function main() {
  const mod = await import("file:///" + RUNTIME.replace(/\\/g, "/"));
  const R = mod.Qwen4MoeForConditionalGeneration || mod.default;

  if (!globalThis.navigator) globalThis.navigator = {};
  globalThis.navigator.gpu = create([]);
  globalThis.__QWEN4GO_HF__ = MOUNT;

  console.log("calling from_pretrained in Node...");
  const ac = new AbortController();
  const timer = setTimeout(() => ac.abort(), 30000);

  try {
    const model = await R.from_pretrained(REPO, {
      file: FILE,
      mmproj: MMPROJ,
      maxLength: 8192,
      fetch: globalThis.fetch.bind(globalThis),
      signal: ac.signal,
      onProgress: (e) => {
        if (e.status === "init" || e.status === "weights") {
          console.log("[progress]", e.status, e.message || "", e.kind || "", e.loaded || "", e.total || "");
        }
      },
    });
    clearTimeout(timer);
    console.log("LOADED", !!model);
    if (model.dispose) await model.dispose();
  } catch (e) {
    clearTimeout(timer);
    console.log("ERR", e && e.message);
  }
}

main().catch((e) => { console.log("FATAL", e && e.message); process.exit(1); });
