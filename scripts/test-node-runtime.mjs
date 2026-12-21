// Can the Qwen4 WebGPU runtime run in Node (no browser) via Dawn?
import { createRequire } from "node:module";
import path from "node:path";
import { fileURLToPath } from "node:url";

const require = createRequire(import.meta.url);
const { create, globals } = require("webgpu");
Object.assign(globalThis, globals);

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const RUNTIME = path.join(__dirname, "..", "web", "Qwen4MoeForConditionalGeneration.js");

async function main() {
  console.log("importing runtime...");
  const mod = await import("file:///" + RUNTIME.replace(/\\/g, "/"));
  const R = mod.Qwen4MoeForConditionalGeneration || mod.default;
  console.log("runtime imported:", typeof R, R && R.name);

  // Does it need navigator.gpu?
  if (!globalThis.navigator) globalThis.navigator = {};
  if (!globalThis.navigator.gpu) {
    console.log("navigator.gpu missing — injecting Dawn gpu");
    globalThis.navigator.gpu = create([]);
  }

  const adapter = await navigator.gpu.requestAdapter({ powerPreference: "high-performance" });
  console.log("adapter:", adapter?.info?.vendor, adapter?.info?.architecture);

  // Try checkAvailability with a tiny fake repo? It needs network + GGUF header.
  // Instead test that the module's exports exist and a device can be made.
  const device = await adapter.requestDevice();
  console.log("device ok:", !!device);
  console.log("RUNTIME_IMPORT_OK");
}

main().catch((e) => {
  console.log("ERR", e && e.message);
  console.log(e && e.stack ? e.stack.split("\n").slice(0, 5).join("\n") : "");
  process.exit(1);
});
