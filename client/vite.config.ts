import { defineConfig } from 'vite';
import { createHash } from 'node:crypto';
import { resolve } from 'node:path';
import { version } from './package.json';

// In dev, proxy socket.io + the REST API to the local signaling server so the
// browser only talks to one origin. In production, nginx does the same.
export default defineConfig({
  plugins: [{
    name: 'openroom-client-version',
    transformIndexHtml(html, { server }) {
      if (server) return html.replace('__CLIENT_VERSION__', `v${version} · dev`);
    },
    // The Docker build has only client/, not Git. Identify the emitted web
    // bundle, including HTML and CSS, before stamping its own landing page.
    generateBundle: {
      order: 'post',
      handler(_, bundle) {
        const index = bundle['index.html'];
        if (index?.type !== 'asset') return;
        const hash = createHash('sha256');
        for (const name of Object.keys(bundle).sort()) {
          const file = bundle[name];
          hash.update(name).update(file.type === 'chunk' ? file.code : file.source);
        }
        const id = hash.digest('hex').slice(0, 8);
        index.source = String(index.source).replace('__CLIENT_VERSION__', `v${version} · ${id}`);
      },
    },
  }],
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