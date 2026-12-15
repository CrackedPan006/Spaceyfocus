import react from '@vitejs/plugin-react'
import { defineConfig } from 'vite'

// These two headers enable cross-origin isolation (fast multi-threaded WASM).
const isolationHeaders = {
  'Cross-Origin-Opener-Policy': 'same-origin',
  'Cross-Origin-Embedder-Policy': 'require-corp',
}

// Cloudflare Pages rejects files over 25 MiB. The ONNX wasm is loaded from a CDN instead
// (see wasmPaths in src/stt-worker.js), so it must not be part of the build output.
function dropLargeWasm() {
  return {
    name: 'drop-large-wasm',
    apply: 'build',
    generateBundle(_, bundle) {
      for (const name of Object.keys(bundle)) {
        if (/ort-wasm.*\.wasm$/.test(name)) delete bundle[name]
      }
    },
  }
}

export default defineConfig({
  plugins: [react(), dropLargeWasm()],
  server: { headers: isolationHeaders },
  preview: { headers: isolationHeaders },
  optimizeDeps: {
    exclude: ['onnxruntime-web', 'openwakeword-wasm-browser'],
  },
  base: '/assistant/',
  build: { outDir: '../../public/assistant', emptyOutDir: true },
})