// Full load of Qwen4-35B-A3B on the discrete GPU, no abort.
// Logs progress to data/full-load.log and telemetry.
// Usage: node scripts/full-load.mjs [--minutes 120] [--url <app url>]
import { spawn } from "node:child_process";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { fileURLToPath } from "node:url";

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const ROOT = path.resolve(__dirname, "..");
const CHROME = "C:\\Program Files\\Google\\Chrome\\Application\\chrome.exe";
const PORT = 9335;

const argv = process.argv.slice(2);
const val = (f, d) => {
  const i = argv.indexOf(f);
  return i >= 0 ? argv[i + 1] : d;
};
const MINUTES = Number(val("--minutes", 120));
const URL =
  val("--url", "http://127.0.0.1:8787/") +
  (val("--url")
    ? ""
    : "?src=unsloth/Qwen4-35B-A3B-GGUF&file=UD-Q2_K_XL/Qwen4-35B-A3B-UD-Q2_K_XL-00001-of-00002.gguf&mmproj=mmproj-F16.gguf&nocache");

const profile = path.join(os.tmpdir(), "q4g-full-" + Date.now());
const logFile = path.join(ROOT, "data", "full-load.log");
fs.mkdirSync(path.dirname(logFile), { recursive: true });

function log(line) {
  const s = `[${new Date().toISOString()}] ${line}`;
  console.log(s);
  fs.appendFileSync(logFile, s + "\n");
}

const chrome = spawn(
  CHROME,
  [
    "--headless=new",
    "--enable-unsafe-webgpu",
    "--enable-features=Vulkan,WebGPU",
    "--ignore-gpu-blocklist",
    "--force_high_performance_gpu",
    "--remote-debugging-port=" + PORT,
    "--user-data-dir=" + profile,
    "about:blank",
  ],
  { stdio: "ignore" },
);

const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

async function getWsUrl() {
  for (let i = 0; i < 60; i++) {
    try {
      const r = await fetch(`http://127.0.0.1:${PORT}/json/version`);
      const j = await r.json();
      if (j.webSocketDebuggerUrl) return j.webSocketDebuggerUrl;
    } catch {}
    await sleep(500);
  }
  throw new Error("chrome devtools not reachable");
}

function cdp(ws) {
  let id = 0;
  const pending = new Map();
  ws.addEventListener("message", (ev) => {
    const msg = JSON.parse(ev.data);
    if (msg.id && pending.has(msg.id)) {
      pending.get(msg.id)(msg);
      pending.delete(msg.id);
    }
  });
  return (method, params = {}, sessionId) =>
    new Promise((resolve) => {
      const myId = ++id;
      pending.set(myId, resolve);
      const msg = { id: myId, method, params };
      if (sessionId) msg.sessionId = sessionId;
      ws.send(JSON.stringify(msg));
    });
}

async function main() {
  log("starting full load, url=" + URL);
  const wsUrl = await getWsUrl();
  const ws = new WebSocket(wsUrl);
  await new Promise((res, rej) => {
    ws.addEventListener("open", res);
    ws.addEventListener("error", rej);
  });
  const send = cdp(ws);

  const target = await send("Target.createTarget", { url: URL });
  const sessionId = (await send("Target.attachToTarget", { targetId: target.result.targetId, flatten: true }))
    .result.sessionId;

  const evalIn = async (expr) => {
    const r = await send("Runtime.evaluate", { expression: expr, returnByValue: true }, sessionId);
    return r.result?.result?.value;
  };

  // wait for the load button
  let clicked = false;
  for (let i = 0; i < 120; i++) {
    await sleep(1000);
    const ok = await evalIn("!!document.getElementById('model-load')");
    if (ok) {
      await evalIn("document.getElementById('model-load').click()");
      clicked = true;
      log("clicked Load model");
      break;
    }
  }
  if (!clicked) {
    log("load button never appeared");
    return;
  }

  const deadline = Date.now() + MINUTES * 60 * 1000;
  let last = "";
  while (Date.now() < deadline) {
    await sleep(15000);
    const state = await evalIn(`JSON.stringify({
      phase: document.getElementById('transfer-phase')?.textContent || null,
      value: document.getElementById('transfer-value')?.textContent || null,
      status: document.getElementById('statusText')?.textContent || null,
      model: !!globalThis.__QWEN4GO_MODEL__,
      err: document.getElementById('model-note')?.textContent || null
    })`);
    if (state && state !== last) {
      last = state;
      log(state);
    }
    try {
      const s = JSON.parse(state || "{}");
      if (s.model) {
        log("MODEL LOADED");
        break;
      }
      if (s.phase && /error|interrupted|stalled/i.test(s.phase)) {
        log("LOAD FAILED: " + s.phase);
        break;
      }
    } catch {}
  }

  log("done");
  try { ws.close(); } catch {}
  try { chrome.kill(); } catch {}
  await sleep(1500);
  try { fs.rmSync(profile, { recursive: true, force: true }); } catch {}
}

main().catch((e) => {
  log("ERROR " + String(e && e.stack || e));
  try { chrome.kill(); } catch {}
  process.exit(1);
});
