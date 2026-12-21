# Changelog

## v0.1.0 — 2026-12-21 (prerelease)

First public cut. Everything below was measured or observed on the test laptop
(Windows, Node 24, Chrome 159, GTX 960M 4 GB + Intel HD 530, 8 GB RAM) unless
marked as a projection.

### Added

- Vendored the official Qwen4 WebGPU app (`webml-community/Qwen4-WebGPU`) into
  `web/`, patched so the model host is overridable (`__QWEN4GO_HF__`) and the
  bearer guard only fires for real huggingface.co.
- `server/mount-server.mjs`: static app + HEAD/Range/ETag proxy at `/mount/*`,
  telemetry API (`/api/telemetry`), `/data/*` route.
- `launcher.mjs`: start server, pick a free port, open a WebGPU browser with
  `--force_high_performance_gpu`.
- `web/qwen4go.config.js`: mount base URL + `?src=` / `?file=` / `?mmproj=` /
  `?ctx=` / `?nocache` overrides.
- `web/dashboard.html`: targets vs measured, adapter verdict, catalog table,
  quant ladder.
- `web/probe.html`: real adapter probe (`from_pretrained`, abort after device
  check, report verdict + missing features).
- `web/probe-vram.html`, `web/probe-gflops.html`, `web/probe-bandwidth.html`.
- `catalog.json` + `scripts/catalog-check.mjs`: 4 variants verified through the
  mount (HEAD 200, Range 206, magic `GGUF`).
- `scripts/patch-runtime.cjs`, `patch-telemetry.cjs`, `patch-src.cjs`.
- `scripts/gguf-meta.mjs`, `gguf-vram.mjs`: read GGUF metadata and compute the
  real VRAM footprint from the tensor table.
- `scripts/bench-mount.mjs`, `bench-nvidia.mjs`, `run-on-gpu.mjs`,
  `full-load.mjs`, `send-prompt.mjs`, `rea-summary.mjs`.
- `server/node-runner.mjs`: the same runtime in Node via Dawn
  (`npm install webgpu`), OpenAI-compatible `/v1/chat/completions`,
  `/v1/benchmark`, `/v1/models`, `/health`.
- `.github/workflows/ci.yml`: syntax check, catalog validation, patch
  idempotency.
- `NOTICE.md`: upstream runtime licence is unstated; third-party MIT files kept.

### Findings

- **Adapter masking is not needed.** Both Intel gen-9 (no f16/sg/sgmat/dp4a)
  and GTX 960M Maxwell (subgroups yes, f16 no, sgmat no) pass the runtime's
  device check and reach weight streaming.
- **WebGPU without a browser works.** Dawn node bindings return the NVIDIA
  adapter directly; compute shader round-trip OK; runtime imports;
  `from_pretrained` passes the device check.
- **Compute ceiling** (f32 matmul, 1024³): Intel gen-9 5.83 GFLOPS, GTX 960M
  76.83 GFLOPS → ~12.8 tok/s for 3B active params.
- **Bandwidth**: 19.5 GB/s on GTX 960M → ~8.8 tok/s for Q2 (2.2 GB/token).
  Both limits land at 9–13 tok/s on this GPU.
- **Mount throughput**: 5.8 MB/s single stream, saturates at ~5.5 MB/s;
  28.09 GB cold load ≈ 83 min.
- **Architecture** (GGUF header): hybrid SSM+attention, 41 blocks,
  full_attention_interval 4 (~11 full-attention layers), 16/2 heads,
  256 experts / 8 active, 1M context.
- **KV cache** is f16, allocated at `maxLength`: 176 MB @8k, 2.82 GB @128k,
  22.0 GB @1M.
- **PLE table** (`per_layer_token_embd.weight`, 10.73 GiB, whole shard 2):
  streamed to OPFS at load, uploaded to GPU buffers at generation when
  `maxStorageBuffersPerShaderStage >= 10` (adapters here: 16).
- **VRAM for Q2**: 25.59 GiB (14.86 main + 10.73 PLE); +KV → 25.77 @8k,
  28.41 @128k, 47.59 @1M.
- **TTFT path**: prefix snapshot store (IndexedDB `webgpu-prefix-snapshots`)
  persists the system-prefix KV and restores it on a repeated prefix, skipping
  prefill. `?nocache` does not disable it.
- **Concurrency**: one turn at a time (`acquireLease`), one session at a time
  (`create_session`).
- **Disk**: without `?nocache` the runtime wrote 4.1 GB into the Chrome profile;
  with `?nocache` the profile stayed 0.0 MB. On 8 GB RAM the pagefile still
  reached 5.3 GB during a full load.

### Known limits

- No full generation was completed on the 8 GB test laptop (25.59 GiB VRAM
  needed vs 4 GB; 8 GB RAM).
- All tok/s figures are projections from measured bandwidth + GPU specs, not
  measured generation.
- Upstream runtime licence is unstated (see `NOTICE.md`).
