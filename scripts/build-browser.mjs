import { build } from 'esbuild';
import { copyFile, mkdir, readFile, writeFile } from 'node:fs/promises';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { createRequire } from 'node:module';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const dist = path.join(root, 'dist');
await mkdir(dist, { recursive: true });

await build({
  absWorkingDir: root,
  entryPoints: ['workbench/code-page.ts'],
  outdir: dist,
  chunkNames: 'chunks/[name]-[hash]',
  bundle: true,
  splitting: true,
  format: 'esm',
  platform: 'browser',
  target: ['chrome120'],
  sourcemap: true,
  logLevel: 'info',
});

// The export entry directly bundles the engine-owned media I/O implementation.

const require = createRequire(import.meta.url);
const threeDir = path.dirname(require.resolve('three'));

// Keep ENGINE_VERSION.txt in step with the protocol constant instead of a second literal.
const protocolVersion = /PROTOCOL_VERSION\s*=\s*'([^']+)'/
  .exec(await readFile(path.join(root, 'src/protocol.ts'), 'utf8'))?.[1];
if (!protocolVersion) throw new Error('Unable to read PROTOCOL_VERSION from src/protocol.ts');

await Promise.all([
  copyFile(path.join(root, 'workbench/code-page.html'), path.join(dist, 'code-page.html')),
  copyFile(path.join(threeDir, 'three.module.js'), path.join(dist, 'three.module.js')),
  copyFile(path.join(threeDir, 'three.core.js'), path.join(dist, 'three.core.js')),
  writeFile(path.join(dist, 'ENGINE_VERSION.txt'), `${new Date().toISOString()}\nsource: ticktoon protocol v${protocolVersion}\n`),
]);
