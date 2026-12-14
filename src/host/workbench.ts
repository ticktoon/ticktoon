/**
 * A running `ticktoon workbench` publishes its page URL here.
 *
 * Every other command runs in a fresh process, but the browser window is shared:
 * if `shot` started its own server and navigated the window to it, the
 * workbench's watcher would keep reloading a page whose server had already
 * exited. Recording the live URL lets the short-lived commands reuse it — no
 * navigation, no second port, and the workbench keeps working while an agent
 * captures frames.
 */
import { mkdir, readFile, rm, writeFile } from 'node:fs/promises';
import path from 'node:path';

export interface WorkbenchState {
  /** Page URL served by the workbench process. */
  url: string;
  /** Project the page was compiled from; a different project must not reuse it. */
  dir: string;
  pid: number;
  startedAt: string;
}

const STATE_DIR = '.ticktoon';
const STATE_FILE = 'workbench.json';

function statePath(dir: string): string {
  return path.join(dir, STATE_DIR, STATE_FILE);
}

export async function writeWorkbenchState(dir: string, state: WorkbenchState): Promise<void> {
  const file = statePath(dir);
  await mkdir(path.dirname(file), { recursive: true });
  await writeFile(file, `${JSON.stringify(state, null, 2)}\n`, 'utf8');
}

export async function clearWorkbenchState(dir: string): Promise<void> {
  await rm(statePath(dir), { force: true });
}

/**
 * Returns the live workbench for `dir`, or null.
 *
 * Liveness is proven by fetching the page, not by checking the pid: a workbench
 * that crashed leaves a pid here, and a stale record would make every later
 * command navigate to a dead port.
 */
export async function readWorkbenchState(dir: string): Promise<WorkbenchState | null> {
  let parsed: WorkbenchState;
  try {
    parsed = JSON.parse(await readFile(statePath(dir), 'utf8')) as WorkbenchState;
  } catch {
    return null;
  }
  if (!parsed.url || path.resolve(parsed.dir) !== path.resolve(dir)) return null;
  try {
    const response = await fetch(parsed.url, { signal: AbortSignal.timeout(2000) });
    if (!response.ok) return null;
  } catch {
    await clearWorkbenchState(dir);
    return null;
  }
  return parsed;
}
