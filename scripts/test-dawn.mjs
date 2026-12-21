// Test: WebGPU in Node via Dawn (no browser).
import { createRequire } from "node:module";
const require = createRequire(import.meta.url);
const { create, globals } = require("webgpu");
Object.assign(globalThis, globals);

(async () => {
  const gpu = create([]);
  const adapter = await gpu.requestAdapter();
  if (!adapter) { console.log("NO_ADAPTER"); return; }
  const info = adapter.info || {};
  console.log("adapter:", JSON.stringify({ vendor: info.vendor, arch: info.architecture, device: info.device, desc: info.description }));
  const feats = [...adapter.features].sort();
  console.log("features:", feats.length, feats.join(","));

  const device = await adapter.requestDevice();
  const module = device.createShaderModule({
    code: `
      @group(0) @binding(0) var<storage, read_write> out: array<f32>;
      @compute @workgroup_size(64)
      fn main(@builtin(global_invocation_id) gid: vec3<u32>) {
        out[gid.x] = f32(gid.x) * 2.0;
      }`,
  });
  const pipeline = await device.createComputePipelineAsync({
    layout: "auto",
    compute: { module, entryPoint: "main" },
  });
  const buf = device.createBuffer({ size: 256 * 4, usage: GPUBufferUsage.STORAGE | GPUBufferUsage.COPY_SRC });
  const bind = device.createBindGroup({
    layout: pipeline.getBindGroupLayout(0),
    entries: [{ binding: 0, resource: { buffer: buf } }],
  });
  const enc = device.createCommandEncoder();
  const pass = enc.beginComputePass();
  pass.setPipeline(pipeline);
  pass.setBindGroup(0, bind);
  pass.dispatchWorkgroups(4);
  pass.end();
  device.queue.submit([enc.finish()]);
  await device.queue.onSubmittedWorkDone();

  const read = device.createBuffer({ size: 256 * 4, usage: GPUBufferUsage.COPY_DST | GPUBufferUsage.MAP_READ });
  const enc2 = device.createCommandEncoder();
  enc2.copyBufferToBuffer(buf, 0, read, 0, 256 * 4);
  device.queue.submit([enc2.finish()]);
  await read.mapAsync(GPUMapMode.READ);
  const arr = new Float32Array(read.getMappedRange().slice(0));
  console.log("compute ok, out[0..5] =", Array.from(arr.slice(0, 6)));
  console.log("COMPUTE_OK");
})().catch((e) => { console.log("ERR", e.message); process.exit(1); });
