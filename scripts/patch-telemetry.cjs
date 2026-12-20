// qwen-4-go :: patch-telemetry
// Adds a measurement hook to the vendored app: every completed generation
// reports the runtime's own numbers (tokens, timings, finish reason) to the
// local mount server, which appends them to data/telemetry.jsonl.
//
// Idempotent. Usage: node scripts/patch-telemetry.cjs
const fs = require("fs");
const path = require("path");

const target = path.join(__dirname, "..", "web", "app.js");

const FROM = 'let k=await _.result;E.cancel(),E.render(T.bubble,R,!1),T.meta(k),';
const TO =
  'let k=await _.result;E.cancel(),E.render(T.bubble,R,!1),T.meta(k),' +
  '((d)=>{try{fetch("/api/telemetry",{method:"POST",headers:{"content-type":"application/json"},body:JSON.stringify(d)}).catch(()=>{});globalThis.dispatchEvent(new CustomEvent("qwen4go:usage",{detail:d}))}catch{}})({usage:k.usage,timings:k.timings,finish_reason:k.finish_reason,model:globalThis.__QWEN4GO_SRC__||"unsloth/Qwen4-35B-A3B-GGUF",quant:q("chat-quant").textContent,at:Date.now()}),';

function main() {
  if (!fs.existsSync(target)) {
    console.error("app not found: " + target);
    process.exit(1);
  }
  let text = fs.readFileSync(target, "utf8");
  if (text.includes("/api/telemetry")) {
    console.log("already patched");
    return;
  }
  if (!text.includes(FROM)) {
    console.error("anchor missing (app.js version changed?)");
    process.exit(1);
  }
  text = text.replace(FROM, TO);
  fs.writeFileSync(target, text, "utf8");
  console.log("telemetry hook installed");
}

main();
