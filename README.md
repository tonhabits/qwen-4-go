# qwen-4-go

Run **Qwen4-35B-A3B** in a browser on WebGPU, with the weights mounted over a
local HTTP range server instead of downloaded to disk. One launcher, no account,
no API key, no vendor SDK.

The runtime is the official Qwen4 WebGPU application (from
`webml-community/Qwen4-WebGPU`), vendored here and patched so its model host is
a local mount rather than `huggingface.co`.

- [CHANGELOG.md](CHANGELOG.md) — what shipped in v0.1.0 and every measured finding
- [ROADMAP.md](ROADMAP.md) — milestones M1–M8 with concrete gates

## What actually works today

Verified on 2026-12-20/21 on Windows (Node 24, Chrome 159, WebGPU):

| Piece | State |
|---|---|
| Official Qwen4 WebGPU app vendored into `web/` | done |
| Runtime patched: model host is overridable (`__QWEN4GO_HF__`) | done |
| Local mount server: HEAD + Range + ETag proxy, no token | done, tested |
| Runtime pulls GGUF shards + mmproj through the local mount | done, observed in server log |
| Launcher: starts server, opens WebGPU browser | done |
| Telemetry hook + dashboard (`/dashboard.html`) | done |
| Adapter probe (`/probe.html`) | done |
| Adapter without `shader-f16`/`subgroups` accepted by the runtime | **verified** — see below |
| `?src=` override for other repos (abliterated/uncensored) | fixed |
| Catalog of 4 variants verified through the mount | done |
| Full 35B generation on this machine | **not reached** — see below |

### Adapter finding (2026-12-21)

The runtime's own device check **accepts** an adapter that lacks
`shader-f16`, `subgroups`, `subgroup-size-control`,
`chromium-experimental-subgroup-matrix` and `packed_4x8_integer_dot_product`.

Tested on **two** adapters, both reached weight streaming:

| adapter | shader-f16 | subgroups | subgroup-matrix | dp4a | device check |
|---|---|---|---|---|---|
| Intel HD 530 (gen-9) | no | no | no | no | passed |
| GTX 960M (Maxwell) | no | yes | no | no | passed |

```
[init] Requesting WebGPU device
[init] Reading model headers
[init] Checking device support
[weights] Preparing weight upload
[tokenizer] Loading tokenizer
[weights] Streaming weights 0%
```

So no adapter masking is needed for either class of GPU. Whether the fallback
kernels are fast enough is a separate question — see the compute ceiling below.

Chrome exposes the discrete adapter only with `--force_high_performance_gpu`;
the launcher passes it. Without the flag, both `powerPreference` values return
the Intel iGPU.

Note: `checkAvailability()` is not a reliable gate — it swallows errors and can
report `{ok:true}` without touching the network. Use `from_pretrained` (as
`probe.html` does) for a real verdict.

### Catalog

`catalog.json` lists the base model plus three abliterated/uncensored variants.
`node scripts/catalog-check.mjs` verifies each one through the mount (HEAD 200,
Range 206, magic `GGUF`). Last run: 4/4 OK.

| variant | repo | first GGUF | size |
|---|---|---|---|
| base | `unsloth/Qwen4-35B-A3B-GGUF` | UD-Q2_K_XL shard 1 | 16.16 GB |
| abliterated-sc117 | `SC117/Qwen4-35B-A3B-abliterated-UD-GGUF` | UD-Q2_K_XL shard 1 | 16.16 GB |
| abliterated-huihui | `huihui-ai/Huihui-Qwen4-35B-A3B-abliterated-GGUF` | ISTA-DASLab GSQ-RCO Q2_K_XL shard 1 | 14.46 GB |
| uncensored-open | `OpenUncensored/Qwen4-35B-A3B-Uncensored-GGUF` | Q4_K_M | 36.01 GB |

### `?src=` fix

Upstream `app.js` dropped the `file` argument when a repo override was set,
which produced "name the GGUF 'file' to load from". `scripts/patch-src.cjs`
fixes it and adds `?file=` / `?mmproj=` overrides.

```
http://127.0.0.1:8787/?src=SC117/Qwen4-35B-A3B-abliterated-UD-GGUF&file=UD-Q2_K_XL/Qwen4-35B-A3B-abliterated-UD-Q2_K_XL-00001-of-00002.gguf&mmproj=mmproj-BF16.gguf
```

Verified 2026-12-21: with that URL the runtime requested the abliterated shards
and `mmproj-BF16.gguf` through the mount and started streaming (0.16 / 28.09 GB,
no console errors). Note SC117 ships `mmproj-BF16.gguf`, not `mmproj-F16.gguf`.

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

The full 28 GB load did not finish on the test machine. The machine is a
GTX 960M (4 GB VRAM) with 8 GB RAM — the model cannot be resident there
regardless of how the weights arrive. The mount path is proven; the end-to-end
generation is not.

No RPM, tok/s, concurrency, or context-window number has been measured yet.
Anything claimed otherwise would be invented.

### Compute ceiling (measured 2026-12-21)

`web/probe-gflops.html` runs f32 matmul (1024³, 8 iterations) on the adapter,
naive and tiled (16×16 workgroup tiles), and reports GFLOPS.

| adapter | kernel | ms | GFLOPS |
|---|---|---|---|
| Intel HD 530 (gen-9) | naive 8×8 | 3498 | 4.91 |
| Intel HD 530 (gen-9) | tiled 16×16 | 2945 | **5.83** |
| GTX 960M (Maxwell) | naive 8×8 | 622 | 27.64 |
| GTX 960M (Maxwell) | tiled 16×16 | 224 | **76.83** |

The discrete GPU is **13.2×** faster than the iGPU. Chrome only exposes it
with `--force_high_performance_gpu` (the launcher now passes it).

Qwen4-35B-A3B activates ~3B params per token, so one token costs roughly
2 × 3e9 = 6 GFLOP.

| adapter | ceiling | gap to 200 tok/s |
|---|---|---|
| Intel gen-9 | ~0.97 tok/s | ~206× |
| GTX 960M | ~12.8 tok/s | ~15.6× |

The 200 tok/s target needs ~1200 GFLOPS. Neither adapter reaches it. Tiling
bought ~19% on Intel and ~2.8× on Maxwell, so the limit is the silicon.
The runtime's real kernels (f16, subgroup matrix) would be faster where the
adapter supports them; neither adapter here has `shader-f16` or
`subgroup-matrix` (Maxwell has `subgroups` + `subgroup-size-control`).

### VRAM ceiling (measured 2026-12-21)

`web/probe-vram.html` allocates 64 MB storage buffers until the adapter refuses
or a 12 GB cap is hit.

- Allocated **12.00 GB in 192 buffers**, stopped by the cap, no error.
- The machine has 7.9 GB RAM total (0.3 GB free after the probe), so the
  allocation is over-committed virtual memory, not resident VRAM.
- The smallest Qwen4 quant is 19.81 GB (UD-IQ1_S), so even the virtual ceiling
  is below the smallest model.

### TTFT path: prefix snapshot cache (2026-12-21)

The runtime keeps a **prefix snapshot store** (`prefixSnapshotStore`, default
`dm()` → IndexedDB database `webgpu-prefix-snapshots`).

- After a turn it exports the KV cache for the system prefix and saves it
  (`persistSystemPrefix` → `#M` → `exportPrefixSnapshot` → `save`).
- On the next request with the same prefix it restores it
  (`restoreSystemPrefix` → `#L` → `load` → `importPrefixSnapshot`), skipping
  the prompt prefill.

Two consequences:

1. **TTFT on a repeated prefix is much lower** than the first request — the
   prefill is skipped. That is the only in-runtime path to a low TTFT.
2. It **writes to IndexedDB**, and `?nocache` does not disable it (the app
   never sets `prefixSnapshotStore`, so the default is always active).

To keep a browser profile clean, the store has to be disabled by passing
`prefixSnapshotStore: null` to `from_pretrained` — the app does not do that
today.

### Concurrency: one turn at a time (2026-12-21)

`acquireLease()` throws `"The model is already generating; one turn runs at a
time"`, and `create_session()` throws `"The model holds one session at a time;
dispose the current one first"`.

So the 2–3 concurrent target needs either several model instances (each with
its own VRAM) or a queue in front. One instance = one turn.

### Architecture facts from the GGUF header (2026-12-21)

`scripts/gguf-meta.mjs` reads the GGUF metadata through the mount (16 MB range,
no download). Qwen4-35B-A3B is a **hybrid SSM + attention** model:

| key | value |
|---|---|
| `block_count` | 41 |
| `full_attention_interval` | 4 → ~11 full-attention layers, rest recurrent (SSM) |
| `attention.head_count` / `head_count_kv` | 16 / 2 |
| `attention.key_length` / `value_length` | 256 / 256 |
| `expert_count` / `expert_used_count` | 256 / 8 |
| `expert_feed_forward_length` | 512 |
| `context_length` | 1,048,576 |
| `ssm.inner_size` / `state_size` | 4096 / 128 |
| `ple.head_vocab_sizes` | 16 heads, ~10M each |

KV cache is f16 (no quantised KV option in the runtime) and is allocated at
`maxLength` up front:

| context | KV cache |
|---|---|
| 8,192 | 176 MB |
| 32,768 | 704 MB |
| 131,072 | 2.82 GB |
| 1,048,576 | **22.0 GB** |

### The PLE table: OPFS at load, VRAM at generation (2026-12-21)

`per_layer_token_embd.weight` is the whole second shard: **10.73 GiB** of the
25.59 GiB model. The runtime treats it as a **row table** (`rowTables() → [Nn]`).

- At load it is streamed into OPFS (`keepTensorLocal` → `em()`), not VRAM.
- At generation `table()` reloads it: if the adapter has
  `maxStorageBuffersPerShaderStage >= 10`, it is uploaded into GPU buffers
  (`Js` → `ei` → `allocateWeightsBuffer`). Otherwise it stays a JS array.

The adapters here have 16 storage buffers per stage, so on this machine the
PLE table **does** end up in VRAM during generation.

So the VRAM footprint of UD-Q2_K_XL is **25.59 GiB** (14.86 main + 10.73 PLE):

| context | VRAM (weights + PLE + KV) |
|---|---|
| 8,192 | 25.77 GiB |
| 32,768 | 26.29 GiB |
| 131,072 | 28.41 GiB |
| 1,048,576 | 47.59 GiB |

What fits:

- **16 GB card**: no (25.77 GiB needed at 8k).
- **24 GB card**: no (25.77 GiB needed at 8k).
- **32 GB card**: Q2 at 8k and 128k; 1M needs 47.59 GiB.
- **1M context**: needs a 48 GB+ card.

### VRAM needed per quant (weights + KV)

| quant | file GiB | @8k | @128k | @1M |
|---|---|---|---|---|
| UD-IQ1_S | 19.81 | 20.0 | 22.6 | 41.8 |
| UD-Q2_K_XL | 25.78 | 25.8 | 28.4 | 47.6 |
| UD-Q3_K_XL | 28.76 | 28.8 | 31.4 | 50.6 |
| UD-IQ4_XS | 29.84 | 29.8 | 32.4 | 51.6 |
| UD-Q4_K_XL | 33.75 | 33.8 | 36.4 | 55.6 |
| UD-Q5_K_XL | 40.23 | 40.2 | 42.8 | 62.0 |
| Q8_0 | 55.87 | 55.9 | 58.5 | 77.7 |
| BF16 | 105.06 | 105.1 | 107.7 | 126.9 |

So a **24 GB card** runs UD-IQ1_S at 8k, a **32 GB card** runs Q2 at 8k/128k,
and 1M context needs ~48 GiB even at Q2.

### Throughput projection by GPU

Bytes per token for Q2: ~3B active × 0.74 B/param ≈ 2.2 GB.

| GPU | bandwidth | tok/s (bandwidth bound) |
|---|---|---|
| GTX 960M (measured 19.5 GB/s) | 19.5 GB/s | ~9 |
| RTX 4090 (spec 1,008 GB/s) | 1,008 GB/s | ~458 |
| RTX 5090 (spec 1,790 GB/s) | 1,790 GB/s | ~814 |
| H100 SXM (spec 3,350 GB/s) | 3,350 GB/s | ~1,523 |

So the 200 tok/s target is reachable on an RTX 4090-class card — but only with
UD-IQ1_S at 8k context, or on a 32 GB card with Q2. The 960M is ~15× short.

### WebGPU without a browser (2026-12-21)

`npm install webgpu` gives Dawn node bindings: a real WebGPU implementation
with no browser and no Chrome flags.

Verified in Node 24 on this machine:

| check | result |
|---|---|
| `requestAdapter({powerPreference:"high-performance"})` | **NVIDIA Maxwell (GTX 960M)** |
| `requestAdapter({powerPreference:"low-power"})` | Intel gen-9 |
| compute shader round-trip | OK (`out[i] = i*2` read back correctly) |
| Qwen4 runtime import | OK |
| `from_pretrained` | passes device check, reaches weight streaming |

So the same runtime the web app uses can run headless in Node. That is the
"100% WebGPU, no browser" path: `server/node-runner.mjs` exposes an
OpenAI-compatible `/v1/chat/completions` on top of it.

```bash
npm install webgpu
node server/mount-server.mjs --port 8787
node server/node-runner.mjs --port 8790 --mount http://127.0.0.1:8787/mount
curl -s localhost:8790/v1/chat/completions -H 'content-type: application/json' \
  -d '{"model":"qwen4-35b-a3b","messages":[{"role":"user","content":"hi"}]}'
```

On this 8 GB laptop the load still spills into RAM (0.4 GB free at 0% weights),
so the runner belongs on a GPU host, not here. The code path is proven; the
throughput numbers are not.

### Memory bandwidth (measured 2026-12-21)

`web/probe-bandwidth.html` streams a 64 MB buffer through a vec4 compute
shader (8 passes + write):

| adapter | GB/s |
|---|---|
| GTX 960M (Maxwell) | **19.5** |

For a Qwen4-35B-A3B Q2 quant (~25.8 GB for 35B params, ~0.74 B/param), one
token reads roughly 3B active params × 0.74 B ≈ **2.2 GB**. At 19.5 GB/s that
is **~8.8 tok/s** — the same order as the 12.8 tok/s compute ceiling. Both
limits land around 9–13 tok/s on this GPU.

### Disk footprint (measured 2026-12-21)

The runtime caches weights in IndexedDB by default. A full load without
`?nocache` wrote **4.1 GB** into the Chrome profile before being stopped at
3.5 GB of model progress. With `?nocache` the profile stayed at **0.0 MB**.

Even with `?nocache`, a full load on this 8 GB machine pushed the Windows
pagefile to **5.3 GB** (23.8 GB allocated) because the weights do not fit in
RAM. That is disk I/O the browser cannot avoid on a machine this small.

So: `?nocache` keeps the browser profile clean, but a 28 GB model on 8 GB RAM
still spills to the pagefile. On a machine with enough RAM/VRAM neither happens.

### Mount throughput (measured 2026-12-21)

`node scripts/bench-mount.mjs` — the cold-load bottleneck:

| streams | chunk | MB/s |
|---|---|---|
| 1 | 16 MB | 5.80 |
| 4 | 8 MB | 5.77 |
| 8 | 4 MB | 5.42 |

Throughput saturates around 5.5–5.8 MB/s regardless of parallelism, so the
limit is the link, not the proxy. At that rate a 28.09 GB cold load takes
about **83 minutes**. Earlier in the day the same link measured 1.8 MB/s
(~4 hours), so the number moves with the network.

The runtime reads weights in 4 MB ranges; the mount serves them as they are
asked for. Nothing is written to disk.

## Run it

```bash
node launcher.mjs
```

That starts the mount server on `127.0.0.1:8787` (or the next free port) and
opens the app in a WebGPU-capable browser.

```bash
node launcher.mjs --probe          # open the adapter probe instead
node launcher.mjs --no-open        # server only
node launcher.mjs --port 8787      # pick a port
node launcher.mjs --ctx 8192       # context length
```

Dashboard: <http://127.0.0.1:8787/dashboard.html>
Adapter probe: <http://127.0.0.1:8787/probe.html>
Catalog check: `node scripts/catalog-check.mjs`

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

## REA static analysis (2026-12-21)

`npx -y rea-agents@6.7.0 analyze-javascript-application web --json` ran on the
patched tree. Evidence id `ev_3751e447d4ff35d7a95b955dd660555e4236d8cff006ceb3f5a555ee806a83c2`.

- 3 JavaScript assets: `Qwen4MoeForConditionalGeneration.js` (2,064,528 B,
  parse partial), `app.js` (84,698 B, parse partial), `qwen4go.config.js`
  (973 B, parse complete)
- 30 endpoint nodes; the only observed network call is `/api/telemetry`
  (`app.js:764`). The rest are low-confidence `*.get` candidates (query-string
  reads, tensor names) — static syntax does not prove they execute.
- 2 unanalyzed inline script bodies: `dashboard.html:61`, `probe.html:34`.
  Their endpoints are absent from the evidence.
- No integrity contradictions.

The full record is 60 MB and gitignored (`data/`). `scripts/rea-summary.mjs`
summarises it without `JSON.parse`.

## CI

`.github/workflows/ci.yml` runs on push: syntax check for every script,
`catalog.json` validation, and a patch-idempotency check (`git diff --exit-code`
after re-running the three patch scripts).

## Credits and licences

This repository's own code and documentation: Apache-2.0 — see `LICENSE`.
Vendored and third-party components remain under their own terms; see `NOTICE.md`.
The upstream runtime's licence is not stated; third-party MIT
files are kept in `web/licenses/`.

- Qwen4 WebGPU app: `webml-community/Qwen4-WebGPU` (see `web/licenses/`).
- Qwen4-35B-A3B weights: Apache-2.0, Alibaba Cloud / Qwen team.
- `web/licenses/vgpu.txt` is the MIT licence of the upstream vGPU component.
