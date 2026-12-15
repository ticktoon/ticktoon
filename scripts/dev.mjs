import { spawn } from 'node:child_process';
import path from 'node:path';
import process from 'node:process';
import { fileURLToPath } from 'node:url';
import { killTree, stopWhenParentExits } from './process-tree.mjs';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const tsc = path.join(root, 'node_modules', 'typescript', 'bin', 'tsc');
const browserBuild = path.join(root, 'scripts', 'build-browser.mjs');
const children = new Set();
let stopping = false;

function run(args, label) {
  const child = spawn(process.execPath, args, { cwd: root, stdio: 'inherit' });
  children.add(child);
  child.on('exit', (code) => {
    children.delete(child);
    if (!stopping && code !== 0) {
      console.error(`ticktoon dev: ${label} exited with ${code}`);
      stop(code ?? 1);
    }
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

run([tsc, '-p', 'tsconfig.json', '--watch', '--preserveWatchOutput'], 'tsc');
run([browserBuild, '--watch'], 'workbench');

console.log('ticktoon dev: Node output and workbench bundle are watching');
console.log('ticktoon dev: run the local CLI in a test project; reload the tab after a workbench rebuild');
