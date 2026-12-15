import { existsSync } from 'node:fs';
import { spawn } from 'node:child_process';
import path from 'node:path';
import process from 'node:process';
import { fileURLToPath } from 'node:url';
import { killTree, stopWhenParentExits } from './process-tree.mjs';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const project = path.join(root, 'playground', 'demo');
const bin = path.join(root, 'bin', 'ticktoon.mjs');
const args = process.argv.slice(2);
const wantsHeadless = args.includes('--headless');

if (!existsSync(path.join(root, 'dist', 'host', 'scaffold.js'))) {
  console.error('ticktoon playground: dist is missing; run `npm run build` first (or `npm run dev`).');
  process.exit(1);
}

if (!existsSync(path.join(project, 'ticktoon.json'))) {
  const { initProject } = await import('../dist/host/scaffold.js');
  const result = await initProject(project, { install: false });
  console.log(`ticktoon playground: created ${result.dir}`);
}

const { browserStatus, shutdownBrowser } = await import('../dist/host/browser.js');
const status = await browserStatus();
const requestedMode = wantsHeadless ? 'headless' : 'headed';
if (status.running && status.state && status.state.mode !== requestedMode) {
  console.log(`ticktoon playground: closing ${status.state.mode} host to open ${requestedMode}`);
  await shutdownBrowser();
}

console.log(`ticktoon playground: opening ${requestedMode} workbench; Ctrl+C stops it`);
const child = spawn(process.execPath, [bin, 'workbench', ...args], { cwd: project, stdio: 'inherit' });
let stopping = false;
const stop = (code = 0) => {
  if (stopping) return;
  stopping = true;
  killTree(child.pid);
  setTimeout(() => process.exit(code), 100);
};
process.once('SIGINT', () => stop(0));
process.once('SIGTERM', () => stop(0));
stopWhenParentExits(() => stop(0));
child.on('exit', (code) => {
  if (!stopping) process.exit(code ?? 0);
});
