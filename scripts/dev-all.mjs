import { spawn } from 'node:child_process';
import path from 'node:path';
import process from 'node:process';
import { fileURLToPath } from 'node:url';
import { killTree, stopWhenParentExits } from './process-tree.mjs';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const tsc = path.join(root, 'node_modules', 'typescript', 'bin', 'tsc');
const children = new Set();
let stopping = false;

function run(args, label) {
  return new Promise((resolve, reject) => {
    const child = spawn(process.execPath, args, { cwd: root, stdio: 'inherit' });
    child.on('exit', (code) => {
      if (code === 0) resolve();
      else reject(new Error(`${label} exited with ${code}`));
    });
    child.on('error', reject);
  });
}

function start(args) {
  const child = spawn(process.execPath, args, { cwd: root, stdio: 'inherit' });
  children.add(child);
  child.on('exit', (code) => {
    children.delete(child);
    if (!stopping && code !== 0) stop(code ?? 1);
  });
  return child;
}

function stop(code = 0) {
  if (stopping) return;
  stopping = true;
  for (const child of children) killTree(child.pid);
  setTimeout(() => process.exit(code), 100);
}

process.once('SIGINT', () => stop(0));
process.once('SIGTERM', () => stop(0));
stopWhenParentExits(() => stop(0));

try {
  await run([path.join(root, 'scripts', 'clean-dist.mjs')], 'clean-dist');
  await run([tsc, '-p', 'tsconfig.json'], 'tsc');
  await run([path.join(root, 'scripts', 'build-browser.mjs')], 'build-browser');
} catch (error) {
  console.error(`ticktoon dev: ${error instanceof Error ? error.message : String(error)}`);
  process.exit(1);
}

start([path.join(root, 'scripts', 'dev.mjs')]);
start([path.join(root, 'scripts', 'playground.mjs'), ...process.argv.slice(2)]);
