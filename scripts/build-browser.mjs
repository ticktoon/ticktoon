import { build, context } from 'esbuild';
import { copyFile, mkdir, readFile, writeFile } from 'node:fs/promises';
import { watch } from 'node:fs';
import path from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { createRequire } from 'node:module';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const dist = path.join(root, 'dist');
const require = createRequire(import.meta.url);
const threeDir = path.dirname(require.resolve('three'));

async function protocolVersion() {
  const version = /PROTOCOL_VERSION\s*=\s*'([^']+)'/
    .exec(await readFile(path.join(root, 'src/protocol.ts'), 'utf8'))?.[1];
  if (!version) throw new Error('Unable to read PROTOCOL_VERSION from src/protocol.ts');
  return version;
}

async function copyStatic() {
  const version = await protocolVersion();
  await Promise.all([
    copyFile(path.join(root, 'workbench/code-page.html'), path.join(dist, 'code-page.html')),
    copyFile(path.join(threeDir, 'three.module.js'), path.join(dist, 'three.module.js')),
    copyFile(path.join(threeDir, 'three.core.js'), path.join(dist, 'three.core.js')),
    writeFile(path.join(dist, 'ENGINE_VERSION.txt'), `${new Date().toISOString()}\nsource: ticktoon protocol v${version}\n`),
  ]);
}

export async function buildBrowser(options = {}) {
  await mkdir(dist, { recursive: true });
  const config = {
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
  };

  if (options.watch) {
    const ctx = await context(config);
    await ctx.rebuild();
    await ctx.watch();
    await copyStatic();
    watch(path.join(root, 'workbench/code-page.html'), async () => {
      await copyFile(path.join(root, 'workbench/code-page.html'), path.join(dist, 'code-page.html'));
      console.log('ticktoon: copied code-page.html');
    });
    console.log('ticktoon: watching workbench; this does not launch a project.');
    console.log('ticktoon: run the local CLI in a project, then reload its tab after a rebuild.');
    return ctx;
  }

  await build(config);
  await copyStatic();
}

if (process.argv[1] && import.meta.url === pathToFileURL(path.resolve(process.argv[1])).href) {
  await buildBrowser({ watch: process.argv.includes('--watch') });
}
