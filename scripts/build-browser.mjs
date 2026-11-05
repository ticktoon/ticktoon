import { build } from 'esbuild';
import { copyFile, mkdir, rm, writeFile } from 'node:fs/promises';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { createRequire } from 'node:module';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const dist = path.join(root, 'dist');
await mkdir(dist, { recursive: true });
await Promise.all([
  rm(path.join(dist, 'scene'), { recursive: true, force: true }),
  rm(path.join(dist, 'export-worker.js'), { force: true }),
  rm(path.join(dist, 'export-worker.js.map'), { force: true }),
  rm(path.join(dist, 'export-host.js'), { force: true }),
  rm(path.join(dist, 'export-host.js.map'), { force: true }),
  rm(path.join(dist, 'export-host.html'), { force: true }),
  rm(path.join(dist, 'composite-worker.html'), { force: true }),
  rm(path.join(dist, 'preview-host.js'), { force: true }),
  rm(path.join(dist, 'preview-host.js.map'), { force: true }),
  rm(path.join(dist, 'preview-host.html'), { force: true }),
]);

await build({
  absWorkingDir: root,
  entryPoints: ['preview/preview-panel.ts', 'preview/preview-page.ts', 'preview/export-page.ts'],
  outdir: dist,
  bundle: true,
  format: 'esm',
  platform: 'browser',
  target: ['chrome120'],
  sourcemap: true,
  logLevel: 'info',
});

await build({
  absWorkingDir: root,
  entryPoints: ['benchmarks/frame-benchmark.ts'],
  outfile: path.join(dist, 'frame-benchmark.js'),
  bundle: true,
  format: 'esm',
  platform: 'browser',
  target: ['chrome120'],
  sourcemap: true,
  logLevel: 'info',
});

await build({
  absWorkingDir: root,
  entryPoints: ['src/io/webav-global.js'],
  outfile: path.join(dist, 'webav.js'),
  bundle: true,
  format: 'iife',
  globalName: 'TicktoonWebAV',
  platform: 'browser',
  target: ['chrome120'],
  sourcemap: true,
  logLevel: 'info',
  alias: {
    '@webav/av-cliper': path.join(root, 'libs/webav/av-cliper/src/index.ts'),
    '@webav/av-canvas': path.join(root, 'libs/webav/av-canvas/src/index.ts'),
    '@webav/internal-utils': path.join(root, 'libs/webav/internal-utils/src/index.ts'),
  },
  define: {
    PKG_VERSION: JSON.stringify('1.2.8-local'),
    'import.meta.env.DEV': 'false',
    'import.meta.env.MODE': JSON.stringify('production'),
    'import.meta.vitest': 'undefined',
  },
});

const require = createRequire(import.meta.url);
const threeDir = path.dirname(require.resolve('three'));
const mp4boxDir = path.dirname(require.resolve('@webav/mp4box.js'));
const opfsToolsDir = path.dirname(require.resolve('opfs-tools'));
const waveResamplerDir = path.dirname(require.resolve('wave-resampler'));
const mp4MuxerDir = path.dirname(require.resolve('mp4-muxer'));

await Promise.all([
  copyFile(path.join(root, 'preview/preview-panel.html'), path.join(dist, 'preview-panel.html')),
  copyFile(path.join(root, 'preview/preview-page.html'), path.join(dist, 'preview-page.html')),
  copyFile(path.join(root, 'preview/export-page.html'), path.join(dist, 'export-page.html')),
  copyFile(path.join(threeDir, 'three.module.js'), path.join(dist, 'three.module.js')),
  copyFile(path.join(threeDir, 'three.core.js'), path.join(dist, 'three.core.js')),
  copyFile(path.join(threeDir, '../LICENSE'), path.join(dist, 'THREE-LICENSE.txt')),
  copyFile(path.join(mp4boxDir, '../LICENSE'), path.join(dist, 'MP4BOX-LICENSE.txt')),
  copyFile(path.join(opfsToolsDir, '../LICENSE'), path.join(dist, 'OPFS-TOOLS-LICENSE.txt')),
  copyFile(path.join(waveResamplerDir, '../LICENSE'), path.join(dist, 'WAVE-RESAMPLER-LICENSE.txt')),
  copyFile(path.join(mp4MuxerDir, '../LICENSE'), path.join(dist, 'MP4-MUXER-LICENSE.txt')),
  writeFile(path.join(dist, 'ENGINE_VERSION.txt'), `${new Date().toISOString()}\nsource: ticktoon protocol v0.1\n`),
]);
