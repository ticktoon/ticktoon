import { defineConfig } from 'vite';

export default defineConfig(({ command }) => ({
  // Relative assets keep the build portable under /ticktoon/examples/.
  base: command === 'build' ? './' : '/',
  server: {
    port: 5180,
  },
  build: {
    target: 'chrome120',
    outDir: 'dist',
  },
}));
