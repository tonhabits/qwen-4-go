#!/usr/bin/env node
/**
 * qwen-4-go :: node runner
 *
 * Runs the Qwen4 WebGPU runtime in Node via Dawn (no browser), and exposes an
 * OpenAI-compatible /v1/chat/completions endpoint.
 *
 * This is the "100% WebGPU, zero browser" path: the same runtime the web app
 * uses, the same mount, but the GPU work happens in a Node process.
 *
 * Requirements: npm install webgpu (Dawn bindings), and the mount server
 * running on --mount (default http://127.0.0.1:8787/mount).
 *
 * Usage:
 *   node server/node-runner.mjs --port 8790 --mount http://127.0.0.1:8787/mount
 */
import http from "node:http";
import path from "node:path";
import { createRequire } from "node:module";
import { fileURLToPath } from "node:url";

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const ROOT = path.resolve(__dirname, "..");
const RUNTIME = path.join(ROOT, "web", "Qwen4MoeForConditionalGeneration.js");

const argv = process.argv.slice(2);
const val = (f, d) => {
  const i = argv.indexOf(f);
  return i >= 0 ? argv[i + 1] : d;
};

const PORT = Number(val("--port", 8790));
const MOUNT = val("--mount", "http://127.0.0.1:8787/mount");
const REPO = val("--repo", "unsloth/Qwen4-35B-A3B-GGUF");
const FILE = val("--file", "UD-Q2_K_XL/Qwen4-35B-A3B-UD-Q2_K_XL-00001-of-00002.gguf");
const MMPROJ = val("--mmproj", "mmproj-F16.gguf");
const CTX = Number(val("--ctx", 8192));

const require = createRequire(import.meta.url);
const { create, globals } = require("webgpu");
Object.assign(globalThis, globals);

let model = null;
let session = null;
let loading = null;

async function loadModel() {
  if (model) return model;
  if (loading) return loading;
  loading = (async () => {
    const mod = await import("file:///" + RUNTIME.replace(/\\/g, "/"));
    const R = mod.Qwen4MoeForConditionalGeneration || mod.default;
    if (!globalThis.navigator) globalThis.navigator = {};
    globalThis.navigator.gpu = create([]);
    globalThis.__QWEN4GO_HF__ = MOUNT;

    console.log("[node-runner] loading", REPO, FILE);
    const m = await R.from_pretrained(REPO, {
      file: FILE,
      mmproj: MMPROJ,
      maxLength: CTX,
      fetch: globalThis.fetch.bind(globalThis),
      onProgress: (e) => {
        if (e.kind === "bytes" && e.total) {
          const pct = Math.round((e.loaded / e.total) * 100);
          if (pct % 10 === 0) console.log(`[node-runner] ${e.status} ${pct}%`);
        }
      },
    });
    model = m;
    session = m.create_session();
    console.log("[node-runner] model ready");
    return m;
  })();
  return loading;
}

function json(res, code, obj) {
  res.writeHead(code, { "content-type": "application/json", "access-control-allow-origin": "*" });
  res.end(JSON.stringify(obj));
}

async function handleChat(req, res, body) {
  const messages = body.messages || [];
  if (!messages.length) return json(res, 400, { error: "messages required" });

  try {
    await loadModel();
    if (!session) session = model.create_session();

    const stream = session.generate(messages, { enable_thinking: false });
    let text = "";
    let reasoning = "";
    for await (const ev of stream) {
      if (ev.type === "text") text += ev.text;
      else if (ev.type === "reasoning") reasoning += ev.text;
    }
    const result = await stream.result;
    const usage = result.usage || {};
    const timings = result.timings || {};

    return json(res, 200, {
      id: "chatcmpl-" + Date.now(),
      object: "chat.completion",
      created: Math.floor(Date.now() / 1000),
      model: body.model || "qwen4-35b-a3b",
      choices: [
        {
          index: 0,
          message: { role: "assistant", content: text, ...(reasoning ? { reasoning_content: reasoning } : {}) },
          finish_reason: result.finish_reason || "stop",
        },
      ],
      usage: {
        prompt_tokens: usage.prompt_tokens || 0,
        completion_tokens: usage.completion_tokens || 0,
        total_tokens: (usage.prompt_tokens || 0) + (usage.completion_tokens || 0),
      },
      timings: {
        ttft_ms: timings.ttft_ms || null,
        tokens_per_second: timings.tokens_per_second || null,
      },
    });
  } catch (e) {
    return json(res, 500, { error: String(e && e.message || e) });
  }
}

const server = http.createServer(async (req, res) => {
  const url = new URL(req.url, `http://127.0.0.1:${PORT}`);

  if (req.method === "OPTIONS") {
    res.writeHead(204, {
      "access-control-allow-origin": "*",
      "access-control-allow-headers": "*",
      "access-control-allow-methods": "GET,POST,OPTIONS",
    });
    return res.end();
  }

  if (url.pathname === "/health") {
    return json(res, 200, { ok: true, model: !!model, mount: MOUNT, repo: REPO });
  }

  if (url.pathname === "/v1/benchmark" && req.method === "POST") {
    let raw = "";
    for await (const c of req) raw += c;
    let body = {};
    try {
      body = JSON.parse(raw || "{}");
    } catch {
      return json(res, 400, { error: "invalid json" });
    }
    try {
      await loadModel();
      const messages = body.messages || [{ role: "user", content: "hi" }];
      const maxNew = Number(body.max_new_tokens || 16);
      const r = await session.benchmarkMessages(messages, maxNew);
      return json(res, 200, r);
    } catch (e) {
      return json(res, 500, { error: String(e && e.message || e) });
    }
  }

  if (url.pathname === "/v1/models") {
    return json(res, 200, {
      object: "list",
      data: [{ id: "qwen4-35b-a3b", object: "model", owned_by: "qwen-4-go" }],
    });
  }

  if (url.pathname === "/v1/chat/completions" && req.method === "POST") {
    let raw = "";
    for await (const c of req) raw += c;
    let body = {};
    try {
      body = JSON.parse(raw || "{}");
    } catch {
      return json(res, 400, { error: "invalid json" });
    }
    return handleChat(req, res, body);
  }

  return json(res, 404, { error: "not found" });
});

server.listen(PORT, "127.0.0.1", () => {
  console.log(`[node-runner] listening on http://127.0.0.1:${PORT}`);
  console.log(`[node-runner] mount ${MOUNT}`);
  console.log(`[node-runner] repo ${REPO} file ${FILE}`);
});
