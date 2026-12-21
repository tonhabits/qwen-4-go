// Send one prompt to a running app instance via CDP and report the timings.
// Usage: node scripts/send-prompt.mjs --port 9335 --prompt "2+2=" --timeout 300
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
const PORT = Number(val("--port", 9335));
const PROMPT = val("--prompt", "Reply with exactly: OK");
const TIMEOUT = Number(val("--timeout", 300));

const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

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
  const r = await fetch(`http://127.0.0.1:${PORT}/json/list`);
  const targets = await r.json();
  const page = targets.find((t) => t.type === "page" && t.url.includes("127.0.0.1:8787"));
  if (!page) throw new Error("no page target on 8787");

  const ws = new WebSocket(page.webSocketDebuggerUrl);
  await new Promise((res, rej) => {
    ws.addEventListener("open", res);
    ws.addEventListener("error", rej);
  });
  const send = cdp(ws);

  const evalIn = async (expr) => {
    const res = await send("Runtime.evaluate", { expression: expr, returnByValue: true, awaitPromise: true });
    return res.result?.result?.value;
  };

  // set the prompt and send
  const ready = await evalIn(`(() => {
    const t = document.getElementById('input');
    const b = document.getElementById('sendBtn');
    if (!t || !b) return 'no elements';
    t.value = ${JSON.stringify(PROMPT)};
    t.dispatchEvent(new Event('input', { bubbles: true }));
    return b.disabled ? 'send disabled' : 'ready';
  })()`);
  console.log("prep:", ready);

  await evalIn(`document.getElementById('sendBtn').click()`);
  console.log("clicked send");

  const deadline = Date.now() + TIMEOUT * 1000;
  let last = "";
  while (Date.now() < deadline) {
    await sleep(5000);
    const state = await evalIn(`JSON.stringify({
      status: document.getElementById('statusText')?.textContent || null,
      stat: document.getElementById('liveStat')?.textContent || null,
      thread: document.getElementById('thread')?.innerText?.slice(-400) || null
    })`);
    if (state && state !== last) {
      last = state;
      console.log(state);
    }
    try {
      const s = JSON.parse(state || "{}");
      if (s.status && /ready/i.test(s.status) && s.thread && s.thread.length > 0) {
        console.log("generation finished");
        break;
      }
    } catch {}
  }

  try { ws.close(); } catch {}
}

main().catch((e) => {
  console.error(e);
  process.exit(1);
});
