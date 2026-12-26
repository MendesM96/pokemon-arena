import { fileURLToPath } from 'node:url';
import { defineConfig } from 'vite';

const SERVER = process.env.ARENA_SERVER ?? 'http://127.0.0.1:2567';

export default defineConfig({
  base: '/',
  resolve: {
    alias: { '@arena/shared': fileURLToPath(new URL('../shared/src/index.ts', import.meta.url)) },
  },
  server: {
    host: '127.0.0.1',
    port: 5174,
    strictPort: true,
    proxy: {
      '/api': SERVER,
      '/ws': { target: SERVER.replace(/^http/, 'ws'), ws: true },
    },
  },
  build: {
    chunkSizeWarningLimit: 2000,
    rollupOptions: { output: { manualChunks: (id) => (id.includes('node_modules/phaser') ? 'phaser' : undefined) } },
  },
});
