import { spawnSync } from 'node:child_process';
import process from 'node:process';

/** Kill a process and all of its descendants. Windows does not cascade termination. */
export function killTree(pid) {
  if (!pid) return;
  if (process.platform === 'win32') {
    spawnSync('taskkill', ['/pid', String(pid), '/T', '/F'], { stdio: 'ignore' });
    return;
  }
  try {
    process.kill(pid, 'SIGTERM');
  } catch {
    // Already gone.
  }
}

/**
 * Calls stop() when the invoking shell disappears.
 *
 * A force-killed parent never sends SIGINT/SIGTERM, and Windows does not kill
 * orphaned children, so without this a dev watcher or workbench server can
 * outlive the terminal that started it.
 */
export function stopWhenParentExits(stop, intervalMs = 2000) {
  const parent = process.ppid;
  if (!parent || parent <= 0) return;
  const timer = setInterval(() => {
    try {
      process.kill(parent, 0);
    } catch (error) {
      if (error?.code === 'ESRCH') stop();
    }
  }, intervalMs);
  timer.unref();
}
