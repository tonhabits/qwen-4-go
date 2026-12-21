// Run a probe page on the discrete GPU via CDP and print the result object.
// Usage: node scripts/run-on-gpu.mjs <url> <globalName> [timeoutSec]
import { spawn } from "node:child_process";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";

const CHROME = "C:\\Program Files\\Google\\Chrome\\Application\\chrome.exe";
const PORT = 9334;
const URL = process.argv[2] || "http://127.0.0.1:8787/probe.html";
const GLOBAL = process.argv[3] || "__PROBE2__";
const TIMEOUT = Number(process.argv[4] || 90);
const profile = path.join(os.tmpdir(), "q4g-run-" + Date.now());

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

  let result = null;
  for (let i = 0; i < TIMEOUT; i++) {
    await sleep(1000);
    const r = await send(
      "Runtime.evaluate",
      { expression: `JSON.stringify(window.${GLOBAL} || null)`, returnByValue: true },
      sessionId,
    );
    const v = r.result?.result?.value;
    if (v && v !== "null") {
      result = JSON.parse(v);
      break;
    }
  }

  console.log(JSON.stringify(result, null, 2));
  try { ws.close(); } catch {}
  try { chrome.kill(); } catch {}
  await sleep(1500);
  try { fs.rmSync(profile, { recursive: true, force: true }); } catch {}
}

main().catch((e) => {
  console.error(e);
  try { chrome.kill(); } catch {}
  process.exit(1);
});
