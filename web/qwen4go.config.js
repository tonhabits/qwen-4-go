// qwen-4-go :: runtime config
// Loaded before app.js. Points the WebGPU runtime at the local mount server.
//
// __QWEN4GO_HF__   base URL the runtime resolves `<repo>/resolve/<rev>/<file>` against.
//                  Default: this origin + /mount, which proxies byte ranges to the
//                  model host with no account and no token. Point it at any mirror
//                  (or a local directory server) to leave HF entirely.
// __QWEN4GO_SRC__  optional override for the model repo id. Leave unset to use the
//                  runtime's own default (unsloth/Qwen4-35B-A3B-GGUF) so the app can
//                  still name the exact GGUF file and projector it wants.
//
// Query overrides: ?hf=<base>  ?src=<repo>  ?ctx=<tokens>  ?nocache
(function () {
  var q = new URLSearchParams(location.search);

  globalThis.__QWEN4GO_HF__ = q.get("hf") || location.origin + "/mount";

  var src = q.get("src");
  if (src) globalThis.__QWEN4GO_SRC__ = src;
})();
