import tailwindcss from '@tailwindcss/vite'
import react from '@vitejs/plugin-react'
import { defineConfig } from 'vite'

// https://vite.dev/config/
export default defineConfig({
  plugins: [react(), tailwindcss()],
  server: {
    // The FastAPI backend (backend/, `uv run fastapi dev app/main.py`) runs on :8000;
    // the frontend calls same-origin /api URLs.
    proxy: {
      '/api': { target: 'http://localhost:8000', changeOrigin: true },
    },
  },
  build: {
    rolldownOptions: {
      output: {
        // Fabric.js is ~300 kB minified; keep it in its own cacheable vendor chunk.
        codeSplitting: {
          groups: [{ name: 'fabric', test: /[\\/]node_modules[\\/]fabric[\\/]/ }],
        },
      },
    },
  },
})
