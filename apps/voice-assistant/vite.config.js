import react from '@vitejs/plugin-react'
import { defineConfig } from 'vite'

// These two headers enable cross-origin isolation (fast multi-threaded WASM).
const isolationHeaders = {
  'Cross-Origin-Opener-Policy': 'same-origin',
  'Cross-Origin-Embedder-Policy': 'require-corp',
}

export default defineConfig(({ command }) => ({
  base: command === 'serve' ? '/' : '/assistant/',
  plugins: [react()],
  build: {
    outDir: '../../public/assistant',
    emptyOutDir: true,
  },
  server: { headers: isolationHeaders },
  preview: { headers: isolationHeaders },
  optimizeDeps: {
    exclude: ['onnxruntime-web', 'openwakeword-wasm-browser'],
  },
}))