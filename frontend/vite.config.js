import { defineConfig } from 'vite'
import react from '@vitejs/plugin-react'

export default defineConfig({
  plugins: [react()],
  server: {
    port: 3000,
    strictPort: false, // if 3000 is taken, try 3001, 3002, ... instead of crashing
    // File-change events don't cross from a Windows folder into a Docker
    // (WSL) container, so hot reload silently stops working there - poll
    // instead when docker-compose.yml asks for it.
    watch: process.env.VITE_USE_POLLING === 'true' ? { usePolling: true, interval: 300 } : undefined,
    proxy: {
      '/api': {
        target: 'http://localhost:8001',
        changeOrigin: true,
      }
    }
  }
})