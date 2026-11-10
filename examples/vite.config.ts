import { defineConfig } from 'vite';
import { fileURLToPath } from 'node:url';

// 依赖通过 file: 链到仓根，产物 dist/ 在 examples 目录之外，得放行。
const engine = fileURLToPath(new URL('..', import.meta.url));

export default defineConfig({
  server: {
    port: 5180,
    fs: { allow: ['.', engine] },
  },
  build: {
    target: 'chrome120',
    outDir: 'dist',
  },
});
