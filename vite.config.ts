import { defineConfig } from 'vite'
import react from '@vitejs/plugin-react'

// SPA for Cloudflare Pages: build as static, runtime routing handled client-side.
export default defineConfig({
  plugins: [react()],
  build: {
    target: 'es2020',
    outDir: 'dist',
  },
  server: {
    host: '0.0.0.0',
    port: 5173,
    allowedHosts: ['.e2b.app', '.e2b.local'],
    proxy: {
      '/api': 'http://localhost:8788',
    },
  },
})
