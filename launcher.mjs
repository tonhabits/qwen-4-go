#!/usr/bin/env node
/**
 * qwen-4-go :: launcher
 *
 * One command: start the local mount server, open the patched Qwen4 WebGPU
 * app in a WebGPU browser. Weights stream over the mount; nothing is saved
 * to disk and no account is needed.
 *
 *   node launcher.mjs              start + open the app
 *   node launcher.mjs --probe      start + open the adapter probe
 *   node launcher.mjs --no-open    start the server only
 *   node launcher.mjs --port 8787  pick a port
 *   node launcher.mjs --ctx 8192   context length
 */
import { spawn } from "node:child_process";
import fs from "node:fs";
import net from "node:net";
import path from "node:path";
import { fileURLToPath } from "node:url";

const __dirname = path.dirname(fileURLToPath(import.meta.url));

const argv = process.argv.slice(2);
const flag = (name) => argv.includes(name);
const value = (name) => {
  const i = argv.indexOf(name);
  return i >= 0 ? argv[i + 1] : undefined;
};

const NO_OPEN = flag("--no-open");
const PROBE = flag("--probe");
const CTX = value("--ctx") || process.env.QWEN4GO_CTX || "";
const WANT_PORT = Number(value("--port") || process.env.QWEN4GO_PORT || 8787);

function portFree(port) {
  return new Promise((resolve) => {
    const s = net.createServer();
    s.once("error", () => resolve(false));
    s.once("listening", () => s.close(() => resolve(true)));
    s.listen(port, "127.0.0.1");
  });
}

async function pickPort(start) {
  for (let p = start; p < start + 20; p++) {
    if (await portFree(p)) return p;
  }
  throw new Error("no free port near " + start);
}

function findBrowser() {
  const candidates =
    process.platform === "win32"
      ? [
          "C:\\Program Files\\Google\\Chrome\\Application\\chrome.exe",
          "C:\\Program Files (x86)\\Google\\Chrome\\Application\\chrome.exe",
          "C:\\Program Files\\Microsoft\\Edge\\Application\\msedge.exe",
          "C:\\Program Files (x86)\\Microsoft\\Edge\\Application\\msedge.exe",
        ]
      : process.platform === "darwin"
        ? [
            "/Applications/Google Chrome.app/Contents/MacOS/Google Chrome",
            "/Applications/Microsoft Edge.app/Contents/MacOS/Microsoft Edge",
            "/Applications/Chromium.app/Contents/MacOS/Chromium",
          ]
        : ["/usr/bin/google-chrome", "/usr/bin/chromium", "/usr/bin/microsoft-edge"];

  return candidates.find((c) => fs.existsSync(c)) || null;
}

async function waitForServer(port, timeoutMs = 15000) {
  const deadline = Date.now() + timeoutMs;
  while (Date.now() < deadline) {
    try {
      const r = await fetch(`http://127.0.0.1:${port}/health`);
      if (r.ok) return true;
    } catch {
      /* not up yet */
    }
    await new Promise((r) => setTimeout(r, 200));
  }
  return false;
}

async function main() {
  const port = await pickPort(WANT_PORT);
  const serverPath = path.join(__dirname, "server", "mount-server.mjs");
  const server = spawn(process.execPath, [serverPath, "--port", String(port)], {
    stdio: "inherit",
    env: { ...process.env, QWEN4GO_PORT: String(port) },
  });

  if (!(await waitForServer(port))) {
    console.error("mount server did not come up on port " + port);
    server.kill();
    process.exit(1);
  }

  const base = `http://127.0.0.1:${port}`;
  const appUrl = new URL(base + "/");
  if (CTX) appUrl.searchParams.set("ctx", CTX);
  const target = PROBE ? base + "/probe.html" : appUrl.toString();

  console.log("");
  console.log("  qwen-4-go is up");
  console.log("  app       " + base + "/");
  console.log("  dashboard " + base + "/dashboard.html");
  console.log("  probe     " + base + "/probe.html");
  console.log("");

  if (!NO_OPEN) {
    const browser = findBrowser();
    if (!browser) {
      console.log("no Chromium-based browser found â€” open this URL by hand:");
      console.log("  " + target);
    } else {
      const child = spawn(
        browser,
        [
          "--new-window",
          "--enable-unsafe-webgpu",
          "--ignore-gpu-blocklist",
          "--force_high_performance_gpu",
          target,
        ],
        { stdio: "ignore", detached: true },
      );
      child.unref();
      console.log("opened in " + path.basename(browser));
    }
  }

  const shutdown = () => {
    try {
      server.kill();
    } catch {
      /* already gone */
    }
    process.exit(0);
  };
  process.on("SIGINT", shutdown);
  process.on("SIGTERM", shutdown);
}

main().catch((err) => {
  console.error(err);
  process.exit(1);
});
