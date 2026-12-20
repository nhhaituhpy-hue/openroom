import { defineConfig } from 'vite';
import { resolve } from 'node:path';

// In dev, proxy socket.io + the REST API to the local signaling server so the
// browser only talks to one origin. In production, nginx does the same.
export default defineConfig({
  server: {
    port: 5173,
    proxy: {
      '/socket.io': {
        target: 'http://localhost:3000',
        ws: true,
        changeOrigin: false,
      },
      '/mcp': { target: 'http://localhost:3000', changeOrigin: false },
      '/api': {
        target: 'http://localhost:3000',
        changeOrigin: false,
      },
    },
  },
  build: {
    outDir: 'dist',
    sourcemap: false,
    rollupOptions: {
      input: {
        main: resolve(process.cwd(), 'index.html'),
        admin: resolve(process.cwd(), 'admin.html'),
        home: resolve(process.cwd(), 'home.html'),
        calendar: resolve(process.cwd(), 'calendar.html'),
        schedule: resolve(process.cwd(), 'schedule.html'),
      },
    },
  },
});