import { defineConfig } from 'vite';

export default defineConfig({
  server: {
    port: 5180,
  },
  build: {
    target: 'chrome120',
    outDir: 'dist',
  },
});
