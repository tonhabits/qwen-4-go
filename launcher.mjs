#!/usr/bin/env node
/**
 * qwen-4-go :: launcher
 *
 * One command: starts the local mount server, then opens the patched Qwen4
 * WebGPU app in a WebGPU-capable browser. The model streams over the mount;
 * nothing is downloaded to disk and no account is needed.
 *
 * Usage:
 *   node launcher.mjs                 start server + open browser
 *   node launcher.mjs --no-open       start server only
 *   node launcher.mjs --port 8787     pick a port
 *   node launcher.mjs --src <repo>    override model repo
 *   node launcher.mjs --ctx 8192      override context length
 */
import { spawn } from "node:child_process";
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const PORT = Number(argValue("--port") || process.env.QWEN4GO_PORT || 8787);
const SRC = argValue("--src") || process.env.QWEN4GO_SRC || "";
const CTX = argValue("--ctx") || process.env.QWEN4GO_CTX || "";
const NO_OPEN = process.argv.includes("--no-open");

function argValue(flag) {
  const i = process.argv.indexOf(flag);
  return i >= 0 ? process.argv[i + 1] : undefined;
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

  for (const c of candidates) {
    if (fs.existsSync(c)) return c;
  }
  return null;
}

function buildUrl() {
  const u = new URL(`http://127.0.0.1:${PORT}/`);
  u.searchParams.set("src", SRC);
  if (CTX) u.searchParams.set("ctx", CTX);
  return u.toString();
}

async function waitForServer(timeoutMs = 15000) {
  const deadline = Date.now() + timeoutMs;
  while (Date.now() < deadline) {
    try {
      const r = await fetch(`http://127.0.0.1:${PORT}/health`);
      if (r.ok) return true;
    } catch {
      /* not up yet */
    }
    await new Promise((r) => setTimeout(r, 250));
  }
  return false;
}

async function main() {
  const serverPath = path.join(__dirname, "server", "mount-server.mjs");
  const server = spawn(process.execPath, [serverPath, "--port", String(PORT)], {
    stdio: "inherit",
    env: { ...process.env, QWEN4GO_PORT: String(PORT) },
  });

  const up = await waitForServer();
  if (!up) {
    console.error("mount server did not come up on port " + PORT);
    server.kill();
    process.exit(1);
  }

  const url = buildUrl();
  console.log("qwen-4-go ready: " + url);

  if (!NO_OPEN) {
    const browser = findBrowser();
    if (!browser) {
      console.log("no Chromium-based browser found; open this URL manually:");
      console.log("  " + url);
    } else {
      const args = [
        "--new-window",
        "--enable-unsafe-webgpu",
        "--enable-features=Vulkan,WebGPU",
        "--ignore-gpu-blocklist",
        url,
      ];
      const child = spawn(browser, args, { stdio: "ignore", detached: true });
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
