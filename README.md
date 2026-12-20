# qwen-4-go

Run **Qwen4-35B-A3B** in a browser on WebGPU, with the weights mounted over a
local HTTP range server instead of downloaded to disk. One launcher, no account,
no API key, no vendor SDK.

The runtime is the official Qwen4 WebGPU application (from
`webml-community/Qwen4-WebGPU`), vendored here and patched so its model host is
a local mount rather than `huggingface.co`.

## What actually works today

Verified on 2026-12-20 on Windows (Node 24, Chrome with WebGPU):

| Piece | State |
|---|---|
| Official Qwen4 WebGPU app vendored into `web/` | done |
| Runtime patched: model host is overridable (`__QWEN4GO_HF__`) | done |
| Local mount server: HEAD + Range + ETag proxy, no token | done, tested |
| Runtime pulls GGUF shards + mmproj through the local mount | done, observed in server log |
| Launcher: starts server, opens WebGPU browser | done |
| Telemetry hook + dashboard (`/dashboard.html`) | done |
| Full 35B generation on this machine | **not reached** — see below |

### What was observed

The patched app asks the local mount for the exact files it needs, in 4 MB
ranges, and the proxy serves them from the model host anonymously:

```
[mount] HEAD /unsloth/Qwen4-35B-A3B-GGUF/resolve/main/UD-Q2_K_XL/Qwen4-35B-A3B-UD-Q2_K_XL-00001-of-00002.gguf
[mount] GET  .../Qwen4-35B-A3B-UD-Q2_K_XL-00001-of-00002.gguf range=bytes=0-4194303
[mount] HEAD .../mmproj-F16.gguf
[mount] GET  .../mmproj-F16.gguf range=bytes=0-4194303
```

Range responses are correct: `206`, `content-range: bytes 0-63/899283200`,
first bytes `GGUF`.

### What was not reached

The full 28 GB load did not finish on the test machine. It reached 1% before the
session closed. The machine is a GTX 960M (4 GB VRAM) with 8 GB RAM — the model
cannot be resident there regardless of how the weights arrive. The mount path is
proven; the end-to-end generation is not.

No RPM, tok/s, concurrency, or context-window number has been measured yet.
Anything claimed otherwise would be invented.

## Run it

```bash
node launcher.mjs
```

That starts the mount server on `127.0.0.1:8787` and opens the app in a
WebGPU-capable browser.

```bash
node launcher.mjs --no-open        # server only
node launcher.mjs --port 8787      # pick a port
node launcher.mjs --ctx 8192       # context length
```

Dashboard: <http://127.0.0.1:8787/dashboard.html>

## How the mount works

The WebGPU runtime never needs the whole file on disk. It reads GGUF weights
with `HEAD` + `Range` requests and streams them into GPU buffers. So the
"virtual NVMe" is an HTTP range feed:

```
browser  ──Range──▶  127.0.0.1:8787/mount/<repo>/resolve/main/<file>
                              │
                              └──Range──▶ model host (default huggingface.co)
```

- No account, no token: public repos are served anonymously.
- No full download: only the ranges the runtime asks for are fetched.
- `QWEN4GO_UPSTREAM` points the mount at any mirror or local directory server,
  so the model host is a setting, not a dependency.

## Layout

```
qwen-4-go/
├─ launcher.mjs              start server + open browser
├─ server/mount-server.mjs   static app + range mount proxy + telemetry API
├─ web/                      vendored Qwen4 WebGPU app (patched)
│  ├─ qwen4go.config.js      mount base URL + optional repo override
│  ├─ dashboard.html         measurement dashboard
│  └─ Qwen4MoeForConditionalGeneration.js   runtime (patched)
├─ scripts/
│  ├─ patch-runtime.cjs      makes the model host overridable
│  └─ patch-telemetry.cjs    reports each generation to the server
└─ data/telemetry.jsonl      appended measurements (gitignored)
```

## Quant ladder

The runtime ships with `UD-Q2_K_XL` (~28 GB) as its default. The repo also
carries, verified present on the model host:

`UD-IQ1_S`, `UD-IQ1_M`, `UD-IQ2_XXS`, `UD-IQ2_XS`, `UD-IQ2_S`, `UD-IQ2_M`,
`UD-IQ3_XXS`, `UD-IQ3_S`, `UD-Q2_K_XL`, `UD-Q3_K_XL`, `UD-Q4_K_S`, `UD-Q4_K_M`,
`UD-Q4_K_XL`, `UD-Q5_K_S`, `UD-Q5_K_M`, `UD-Q5_K_XL`, `UD-Q6_K`, `UD-Q6_K_XL`,
`UD-Q8_K_XL`, `Q8_0`, `BF16`.

The intended progression is to prove a quant end to end, then step up. No step
above `UD-Q2_K_XL` has been tested here.

## Model facts (verified 2026-12-20)

- `Qwen/Qwen4-35B-A3B`, Apache-2.0, released 3–4 Dec 2026.
- MoE: 35B total, ~3B active per token.
- Native context: 1,048,576 tokens.
- Multimodal (text + image), `image-text-to-text`.
- Abliterated / uncensored variants exist on the model host, e.g.
  `huihui-ai/Huihui-Qwen4-35B-A3B-abliterated`,
  `OpenUncensored/Qwen4-35B-A3B-Uncensored`,
  `SC117/Qwen4-35B-A3B-abliterated-UD-GGUF`.
- Those variants are **not** on the serverless routes checked: OpenRouter lists
  `qwen/qwen4-35b-a3b` only (base model, 16 providers, 1M ctx), and no
  abliterated/uncensored entry. HF's router lists the base model only.

## Targets the dashboard tracks

From the brief, unmeasured so far:

- 30–60 RPM normal, 80 peak
- 200–300 tok/s normal, 350 peak
- 2–3 concurrent
- I/O 128k/32k, default 128k/64k
- context window 1M

The dashboard shows these as targets and reports whatever the runtime actually
measures. It does not fill them in.

## Credits and licences

- Qwen4 WebGPU app: `webml-community/Qwen4-WebGPU` (see `web/licenses/`).
- Qwen4-35B-A3B weights: Apache-2.0, Alibaba Cloud / Qwen team.
- `web/licenses/vgpu.txt` is the MIT licence of the upstream vGPU component.
