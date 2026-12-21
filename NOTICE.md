# NOTICE

## Vendored runtime

`web/Qwen4MoeForConditionalGeneration.js`, `web/app.js`, `web/index.html`,
`web/*.css`, `web/assets/*` come from the Hugging Face Space
`webml-community/Qwen4-WebGPU`.

- The Space's `README.md` carries no `license:` field and the runtime file has
  no license header. Upstream redistribution terms are therefore **not stated**.
- Third-party licences that are present upstream are kept in `web/licenses/`:
  - `geist.txt` — Geist font, MIT
  - `lobehub.txt` — LobeHub assets, MIT
  - `vgpu.txt` — Vercel vGPU component, MIT

If you redistribute this repository, treat the runtime's licence status as
unresolved until the upstream authors state one.

## Model weights

Not included in this repository. They are streamed at runtime from the model
host (default `huggingface.co`).

- `Qwen/Qwen4-35B-A3B` — Apache-2.0, Alibaba Cloud / Qwen team
- `unsloth/Qwen4-35B-A3B-GGUF` — quantised builds of the above
- `SC117/Qwen4-35B-A3B-abliterated-UD-GGUF` — abliterated build, Apache-2.0
- `huihui-ai/Huihui-Qwen4-35B-A3B-abliterated-GGUF` — abliterated build, Apache-2.0
- `OpenUncensored/Qwen4-35B-A3B-Uncensored-GGUF` — uncensored build, Apache-2.0

## This repository's own code

`launcher.mjs`, `server/mount-server.mjs`, `scripts/*`, `catalog.json`,
`web/dashboard.html`, `web/probe.html`, `web/qwen4go.config.js` — written for
this project.
