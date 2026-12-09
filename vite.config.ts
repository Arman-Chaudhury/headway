import { defineConfig } from 'vite';

// The game is served from https://<user>.github.io/headway/ in production.
export default defineConfig(({ command }) => ({
  base: command === 'build' ? '/headway/' : '/',
  build: { target: 'es2022', chunkSizeWarningLimit: 2000 },
}));
