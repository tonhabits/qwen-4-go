# Roadmap

Status as of 2026-12-21. Each milestone has a concrete gate; nothing is marked
done until the gate is measured.

## M1 — Prove one full generation on a host that can hold the model

**Why**: everything so far is mount, adapter, and projection. No token has been
generated end to end.

**Gate**: on a GPU with ≥32 GB VRAM (RTX 5090 class) or ≥48 GB for 1M context:

- `node server/mount-server.mjs --port 8787`
- `npm install webgpu`
- `node server/node-runner.mjs --port 8790 --mount http://127.0.0.1:8787/mount`
- `POST /v1/chat/completions` returns a non-empty `choices[0].message.content`
- `POST /v1/benchmark` returns `ttftMs`, `decodeTps`, `tokens`

**Record**: first real TTFT and tok/s numbers in `data/telemetry.jsonl`.

## M2 — Benchmark the quant ladder

**Gate**: for each of UD-IQ1_S, UD-Q2_K_XL, UD-Q3_K_XL, UD-Q4_K_XL, UD-Q5_K_XL,
Q8_0, BF16: one `/v1/benchmark` run at 8k context, recorded with VRAM used.

**Deliverable**: a table in `README.md` with measured tok/s per quant, replacing
the projections.

## M3 — Context scaling

**Gate**: measure TTFT and tok/s at 8k, 32k, 128k, and (if VRAM allows) 1M.
Confirm the KV numbers (176 MB / 704 MB / 2.82 GB / 22.0 GB) against actual
allocation.

## M4 — TTFT target (150–300 ms)

**Gate**: TTFT ≤ 300 ms on a repeated prefix (prefix snapshot hit) and record
the cold-prefix TTFT for comparison.

**Open question**: whether the prefix snapshot store can be kept in memory
instead of IndexedDB (`prefixSnapshotStore: null` disables it; a memory-backed
store would need a small adapter).

## M5 — Concurrency (2–3)

**Gate**: 2–3 simultaneous requests served with measured latency.

**Approach**: the runtime allows one turn and one session per model instance,
so this needs N instances (N × 25.59 GiB VRAM at Q2) or a queue in front.

## M6 — Variant coverage

**Gate**: the abliterated/uncensored repos in `catalog.json` each load and
generate through `?src=` + `?file=` + `?mmproj=`.

**Known**: SC117 uses `mmproj-BF16.gguf`; the others use `mmproj-F16.gguf`
(verify per repo).

## M7 — Clean browser profile by default

**Gate**: a full session with `?nocache` leaves the Chrome profile at 0 MB and
no IndexedDB prefix snapshot is written.

**Change**: pass `prefixSnapshotStore: null` (or a memory store) in the app's
`from_pretrained` call.

## M8 — Licence clarity

**Gate**: upstream runtime licence confirmed or a clean-room replacement
written. Until then the repo stays a prerelease and `NOTICE.md` says so.

## Non-goals (measured and ruled out on this hardware)

- 200 tok/s on a GTX 960M: needs ~1200 GFLOPS; the card measures 76.83.
- 1M context on 32 GB: needs 47.59 GiB at Q2.
- "WebGPU without any adapter": WebGPU always needs a real GPU adapter;
  SwiftShader is CPU and lacks `shader-f16` / `subgroup-matrix` / `dp4a`.
