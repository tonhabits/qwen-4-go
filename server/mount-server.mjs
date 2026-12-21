#!/usr/bin/env node
/**
 * qwen-4-go :: mount server
 *
 * Serves the patched Qwen4 WebGPU app from ./web and exposes a byte-range
 * mount at /mount/* that proxies to the model host (default huggingface.co).
 *
 * Why a mount instead of a download:
 *   The WebGPU runtime reads GGUF weights with HEAD + Range requests and
 *   streams them straight into GPU buffers. It never needs the whole file on
 *   disk. So the "virtual NVMe" is an HTTP range feed, not a local copy.
 *
 * No account, no token: huggingface.co serves public repos anonymously, and
 * this proxy forwards only what the runtime asks for. Point QWEN4GO_UPSTREAM
 * at any mirror to leave HF entirely.
 *
 * Usage: node server/mount-server.mjs [--port 8787]
 */
import http from "node:http";
import fs from "node:fs";
import fsp from "node:fs/promises";
import path from "node:path";
import { Readable } from "node:stream";
import { pipeline } from "node:stream/promises";
import { fileURLToPath } from "node:url";

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const ROOT = path.resolve(__dirname, "..");
const WEB = path.join(ROOT, "web");

const UPSTREAM = (process.env.QWEN4GO_UPSTREAM || "https://huggingface.co").replace(/\/+$/, "");
const PORT = Number(process.env.QWEN4GO_PORT || argValue("--port") || 8787);

const MIME = {
  ".html": "text/html; charset=utf-8",
  ".js": "text/javascript; charset=utf-8",
  ".mjs": "text/javascript; charset=utf-8",
  ".css": "text/css; charset=utf-8",
  ".json": "application/json; charset=utf-8",
  ".svg": "image/svg+xml",
  ".png": "image/png",
  ".woff2": "font/woff2",
  ".bin": "application/octet-stream",
  ".txt": "text/plain; charset=utf-8",
  ".gguf": "application/octet-stream",
};

function argValue(flag) {
  const i = process.argv.indexOf(flag);
  return i >= 0 ? process.argv[i + 1] : undefined;
}

function cors(res) {
  res.setHeader("Access-Control-Allow-Origin", "*");
  res.setHeader("Access-Control-Allow-Headers", "*");
  res.setHeader("Access-Control-Allow-Methods", "GET,HEAD,OPTIONS");
  res.setHeader("Access-Control-Expose-Headers", "Content-Length,Content-Range,Accept-Ranges,ETag");
}

/** Proxy one request to the model host, preserving Range/ETag semantics. */
async function proxyMount(req, res, upstreamPath) {
  const target = UPSTREAM + upstreamPath;
  console.log(`[mount] ${req.method} ${upstreamPath}${req.headers.range ? " range=" + req.headers.range : ""}`);
  const headers = {};
  if (req.headers.range) headers.range = req.headers.range;
  if (req.headers["if-none-match"]) headers["if-none-match"] = req.headers["if-none-match"];
  headers["user-agent"] = "qwen-4-go-mount/1.0";

  let upstream;
  try {
    upstream = await fetch(target, {
      method: req.method === "HEAD" ? "HEAD" : "GET",
      headers,
      redirect: "follow",
    });
  } catch (err) {
    res.writeHead(502, { "content-type": "application/json" });
    res.end(JSON.stringify({ error: "upstream_unreachable", detail: String(err?.message || err) }));
    return;
  }

  const out = {
    "content-type": upstream.headers.get("content-type") || "application/octet-stream",
    "accept-ranges": upstream.headers.get("accept-ranges") || "bytes",
  };
  const len = upstream.headers.get("content-length");
  if (len) out["content-length"] = len;
  const cr = upstream.headers.get("content-range");
  if (cr) out["content-range"] = cr;
  const etag = upstream.headers.get("etag");
  if (etag) out["etag"] = etag;
  cors(res);

  res.writeHead(upstream.status, out);

  if (req.method === "HEAD" || !upstream.body) {
    res.end();
    return;
  }

  try {
    await pipeline(Readable.fromWeb(upstream.body), res);
  } catch (err) {
    // Client cancelled or upstream stalled mid-stream: just close.
    if (!res.writableEnded) res.destroy();
  }
}

/** Serve a file from ./web with range support (for the app assets themselves). */
async function serveStatic(req, res, relPath) {
  const safe = path.normalize(relPath).replace(/^(\.\.[/\\])+/, "");
  const file = path.join(WEB, safe);
  if (!file.startsWith(WEB)) {
    res.writeHead(403).end("forbidden");
    return;
  }
  let stat;
  try {
    stat = await fsp.stat(file);
  } catch {
    res.writeHead(404, { "content-type": "text/plain" });
    res.end("not found: " + relPath);
    return;
  }
  if (stat.isDirectory()) {
    return serveStatic(req, res, path.join(relPath, "index.html"));
  }

  const type = MIME[path.extname(file).toLowerCase()] || "application/octet-stream";
  cors(res);
  res.setHeader("content-type", type);
  res.setHeader("accept-ranges", "bytes");
  res.setHeader("cache-control", "no-cache");

  const range = req.headers.range;
  if (range) {
    const m = /^bytes=(\d*)-(\d*)$/.exec(range);
    if (m) {
      let start = m[1] === "" ? null : Number(m[1]);
      let end = m[2] === "" ? null : Number(m[2]);
      if (start === null && end !== null) {
        start = Math.max(0, stat.size - end);
        end = stat.size - 1;
      } else if (start !== null && end === null) {
        end = stat.size - 1;
      }
      if (start === null || end === null || start > end || start >= stat.size) {
        res.writeHead(416, { "content-range": `bytes */${stat.size}` }).end();
        return;
      }
      end = Math.min(end, stat.size - 1);
      res.writeHead(206, {
        "content-range": `bytes ${start}-${end}/${stat.size}`,
        "content-length": String(end - start + 1),
      });
      if (req.method === "HEAD") return res.end();
      fs.createReadStream(file, { start, end }).pipe(res);
      return;
    }
  }

  res.writeHead(200, { "content-length": String(stat.size) });
  if (req.method === "HEAD") return res.end();
  fs.createReadStream(file).pipe(res);
}

const server = http.createServer(async (req, res) => {
  try {
    const url = new URL(req.url, `http://localhost:${PORT}`);
    const p = decodeURIComponent(url.pathname);

    if (req.method === "OPTIONS") {
      cors(res);
      return res.writeHead(204).end();
    }

    if (p === "/api/telemetry" && req.method === "POST") {
      let body = "";
      for await (const chunk of req) body += chunk;
      try {
        const rec = JSON.parse(body || "{}");
        rec.received_at = new Date().toISOString();
        const dir = path.join(ROOT, "data");
        await fsp.mkdir(dir, { recursive: true });
        await fsp.appendFile(path.join(dir, "telemetry.jsonl"), JSON.stringify(rec) + "\n", "utf8");
        cors(res);
        res.writeHead(200, { "content-type": "application/json" });
        return res.end(JSON.stringify({ ok: true }));
      } catch (err) {
        cors(res);
        res.writeHead(400, { "content-type": "application/json" });
        return res.end(JSON.stringify({ ok: false, error: String(err?.message || err) }));
      }
    }

    if (p === "/api/telemetry" && req.method === "GET") {
      const file = path.join(ROOT, "data", "telemetry.jsonl");
      let rows = [];
      try {
        const raw = await fsp.readFile(file, "utf8");
        rows = raw.split("\n").filter(Boolean).map((l) => JSON.parse(l));
      } catch {
        /* no data yet */
      }
      cors(res);
      res.writeHead(200, { "content-type": "application/json" });
      return res.end(JSON.stringify({ ok: true, count: rows.length, rows }));
    }

    if (p === "/health") {
      cors(res);
      res.writeHead(200, { "content-type": "application/json" });
      return res.end(JSON.stringify({ ok: true, upstream: UPSTREAM, web: WEB }));
    }

    if (p.startsWith("/mount/")) {
      return await proxyMount(req, res, p.slice("/mount".length));
    }

    if (p.startsWith("/data/")) {
      const file = path.join(ROOT, "data", path.basename(p));
      try {
        const buf = await fsp.readFile(file);
        cors(res);
        res.writeHead(200, { "content-type": "application/json", "cache-control": "no-store" });
        return res.end(buf);
      } catch {
        cors(res);
        res.writeHead(404, { "content-type": "application/json" });
        return res.end(JSON.stringify({ error: "not found" }));
      }
    }

    if (p === "/" || p === "") {
      return await serveStatic(req, res, "index.html");
    }

    return await serveStatic(req, res, p.replace(/^\/+/, ""));
  } catch (err) {
    if (!res.headersSent) res.writeHead(500, { "content-type": "text/plain" });
    res.end("server error: " + String(err?.message || err));
  }
});

server.listen(PORT, "127.0.0.1", () => {
  console.log(`qwen-4-go mount server`);
  console.log(`  app    : http://127.0.0.1:${PORT}/`);
  console.log(`  mount  : http://127.0.0.1:${PORT}/mount/<repo>/resolve/<rev>/<file>`);
  console.log(`  upstream: ${UPSTREAM}`);
});
