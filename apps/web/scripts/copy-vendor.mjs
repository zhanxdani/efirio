// Copies the runtime assets of the lazily loaded voice and camera libraries into public/vendor (SPEC N-5):
// they are served from our own origin, so no third-party CDN sees the user. public/vendor is not in git;
// this runs before `vite` and `vite build` (and so on Vercel).
import { copyFileSync, mkdirSync, existsSync, statSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";

const here = dirname(fileURLToPath(import.meta.url));
// The package folders themselves (some packages do not export ./package.json, so no require.resolve).
const pkgDir = (name) => join(here, "..", "node_modules", name);
const out = join(here, "..", "public", "vendor");

const groups = {
  vad: [
    [join(pkgDir("@ricky0123/vad-web"), "dist"), ["vad.worklet.bundle.min.js", "silero_vad_v5.onnx"]],
    [join(pkgDir("onnxruntime-web"), "dist"), ["ort-wasm-simd-threaded.wasm", "ort-wasm-simd-threaded.mjs"]],
  ],
  mediapipe: [
    [join(pkgDir("@mediapipe/tasks-vision"), "wasm"), ["vision_wasm_internal.js", "vision_wasm_internal.wasm"]],
  ],
};

let copied = 0;
for (const [dir, sources] of Object.entries(groups)) {
  const dest = join(out, dir);
  mkdirSync(dest, { recursive: true });
  for (const [from, files] of sources) {
    for (const f of files) {
      const src = join(from, f);
      const dst = join(dest, f);
      if (existsSync(dst) && statSync(dst).size === statSync(src).size && statSync(dst).mtimeMs >= statSync(src).mtimeMs) continue;
      copyFileSync(src, dst);
      copied++;
    }
  }
}
console.log(`vendor assets ready (${copied} copied) in public/vendor`);
