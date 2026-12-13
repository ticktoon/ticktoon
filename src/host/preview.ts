/**
 * A running `ticktoon preview` publishes its page URL here.
 *
 * Every other command runs in a fresh process, but the browser window is shared:
 * if `shot` started its own server and navigated the window to it, the preview's
 * watcher would keep reloading a page whose server had already exited. Recording
 * the live URL lets the short-lived commands reuse it — no navigation, no second
 * port, and the preview keeps working while an agent captures frames.
 */
import { mkdir, readFile, rm, writeFile } from 'node:fs/promises';
import path from 'node:path';

export interface PreviewState {
  /** Page URL served by the preview process. */
  url: string;
  /** Project the page was compiled from; a different project must not reuse it. */
  dir: string;
  pid: number;
  startedAt: string;
}

const STATE_DIR = '.ticktoon';
const STATE_FILE = 'preview.json';

function statePath(dir: string): string {
  return path.join(dir, STATE_DIR, STATE_FILE);
}

export async function writePreviewState(dir: string, state: PreviewState): Promise<void> {
  const file = statePath(dir);
  await mkdir(path.dirname(file), { recursive: true });
  await writeFile(file, `${JSON.stringify(state, null, 2)}\n`, 'utf8');
}

export async function clearPreviewState(dir: string): Promise<void> {
  await rm(statePath(dir), { force: true });
}

/**
 * Returns the live preview for `dir`, or null.
 *
 * Liveness is proven by fetching the page, not by checking the pid: a preview
 * that crashed leaves a pid here, and a stale record would make every later
 * command navigate to a dead port.
 */
export async function readPreviewState(dir: string): Promise<PreviewState | null> {
  let parsed: PreviewState;
  try {
    parsed = JSON.parse(await readFile(statePath(dir), 'utf8')) as PreviewState;
  } catch {
    return null;
  }
  if (!parsed.url || path.resolve(parsed.dir) !== path.resolve(dir)) return null;
  try {
    const response = await fetch(parsed.url, { signal: AbortSignal.timeout(2000) });
    if (!response.ok) return null;
  } catch {
    await clearPreviewState(dir);
    return null;
  }
  return parsed;
}
