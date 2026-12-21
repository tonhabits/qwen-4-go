// qwen-4-go :: patch-src
// Fixes the `?src=` override so a custom repo (e.g. an abliterated GGUF repo)
// still tells the runtime which GGUF file and projector to load.
//
// Upstream bug: when `gt` (the repo override) is set, `r()` drops `file`:
//     {...gt ? {} : {file:o}, mmproj:v, ...}
// so the runtime throws "name the GGUF 'file' to load from".
//
// Fix: always pass the selected file. The repo-level `src` only changes the
// base repo; the file name comes from the picker (or ?file= / ?mmproj=).
//
// Idempotent. Usage: node scripts/patch-src.cjs
const fs = require("fs");
const path = require("path");

const target = path.join(__dirname, "..", "web", "app.js");

const FROM = 'function r({file:o,mmproj:v}){return{...gt?{}:{file:o},mmproj:v,maxLength:xr,...xt.has("nocache")?{cache:!1}:{}}}';
const TO =
  'function r({file:o,mmproj:v}){return{file:xt.get("file")||o,mmproj:xt.get("mmproj")||v,maxLength:xr,...xt.has("nocache")?{cache:!1}:{}}}';

function main() {
  if (!fs.existsSync(target)) {
    console.error("app not found: " + target);
    process.exit(1);
  }
  let text = fs.readFileSync(target, "utf8");
  if (text.includes('file:xt.get("file")||o')) {
    console.log("already patched");
    return;
  }
  if (!text.includes(FROM)) {
    console.error("anchor missing (app.js version changed?)");
    process.exit(1);
  }
  text = text.replace(FROM, TO);
  fs.writeFileSync(target, text, "utf8");
  console.log("src override fixed");
}

main();
