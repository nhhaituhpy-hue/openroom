import { defineConfig } from 'vite';

// In dev, proxy socket.io to the local signaling server so the browser only
// talks to one origin. In production, nginx does the same job (see nginx.conf).
export default defineConfig({
  server: {
    port: 5173,
    proxy: {
      '/socket.io': {
        target: 'http://localhost:3000',
        ws: true,
        changeOrigin: true,
      },
    },
  },
  build: {
    outDir: 'dist',
    sourcemap: false,
  },
});