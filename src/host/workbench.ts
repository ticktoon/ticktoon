/**
 * Global state for the one long-lived Studio (workbench).
 *
 * A Studio stays up and switches projects in place, so its runtime state is a
 * single file at ~/.ticktoon/workbench.json — not one per project. The `dir`
 * field tracks whichever project is currently displayed. User-facing settings
 * live separately in ~/.ticktoon/config.json so editing config never touches
 * runtime state.
 */
import { mkdir, readFile, rename, rm, writeFile } from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';

const HOME_DIR = (): string => process.env.TICKTOON_HOME ?? path.join(os.homedir(), '.ticktoon');
const STATE_FILE = (): string => path.join(HOME_DIR(), 'workbench.json');
const CONFIG_FILE = (): string => path.join(HOME_DIR(), 'config.json');

async function writeJsonAtomic(file: string, value: unknown): Promise<void> {
  await mkdir(path.dirname(file), { recursive: true });
  const temp = `${file}.${process.pid}.tmp`;
  await writeFile(temp, `${JSON.stringify(value, null, 2)}\n`, 'utf8');
  await rename(temp, file);
}

// ---- Runtime state: one live Studio ----------------------------------------

export interface WorkbenchState {
  /** Page URL served by the Studio process. */
  url: string;
  /** Project currently displayed in the Studio. */
  dir: string;
  pid: number;
  startedAt: string;
  /** True when started by an agent with --no-open (no visible window). */
  headless: boolean;
  /** DevTools port of the private headless browser (headless only). */
  browserPort?: number;
  browserProfile?: string;
}

export async function writeWorkbenchState(state: WorkbenchState): Promise<void> {
  await writeJsonAtomic(STATE_FILE(), state);
}

/** Reads the raw record without proving liveness. */
export async function readWorkbenchFile(): Promise<WorkbenchState | null> {
  try {
    const parsed = JSON.parse(await readFile(STATE_FILE(), 'utf8')) as Partial<WorkbenchState>;
    if (!parsed.url || typeof parsed.dir !== 'string' || !Number.isInteger(parsed.pid)) return null;
    // Older records had no headless flag but did carry browserPort; infer it.
    const headless = parsed.headless === true
      || (parsed.headless === undefined && typeof parsed.browserPort === 'number');
    return {
      url: parsed.url,
      dir: parsed.dir,
      pid: parsed.pid as number,
      startedAt: typeof parsed.startedAt === 'string' ? parsed.startedAt : '',
      headless,
      ...(typeof parsed.browserPort === 'number' ? { browserPort: parsed.browserPort } : {}),
      ...(typeof parsed.browserProfile === 'string' ? { browserProfile: parsed.browserProfile } : {}),
    };
  } catch {
    return null;
  }
}

/**
 * Returns the live Studio or null. Liveness is proven by fetching the page,
 * not by trusting the pid: a crashed Studio leaves a stale record behind.
 */
export async function readWorkbenchState(): Promise<WorkbenchState | null> {
  const parsed = await readWorkbenchFile();
  if (!parsed) return null;
  try {
    const response = await fetch(parsed.url, { signal: AbortSignal.timeout(2000) });
    if (!response.ok) throw new Error(`HTTP ${response.status}`);
  } catch {
    await clearWorkbenchState(parsed.pid);
    return null;
  }
  return parsed;
}

/** Clears the state, but only while `pid` still matches (no stale clobber). */
export async function clearWorkbenchState(pid?: number): Promise<void> {
  if (pid !== undefined) {
    const current = await readWorkbenchFile();
    if (!current || current.pid !== pid) return;
  }
  await rm(STATE_FILE(), { force: true });
}

// ---- User settings: projectsRoot -------------------------------------------

export interface UserSettings {
  /** Parent folder whose immediate children are offered as Studio projects. */
  projectsRoot?: string;
}

export async function readUserSettings(): Promise<UserSettings> {
  try {
    const parsed = JSON.parse(await readFile(CONFIG_FILE(), 'utf8')) as Partial<UserSettings>;
    return typeof parsed.projectsRoot === 'string' && parsed.projectsRoot.trim()
      ? { projectsRoot: path.resolve(parsed.projectsRoot) }
      : {};
  } catch {
    return {};
  }
}

export async function writeUserSettings(next: UserSettings): Promise<UserSettings> {
  const current = await readUserSettings();
  const merged: UserSettings = { ...current };
  if (next.projectsRoot !== undefined) {
    const value = next.projectsRoot.trim();
    if (value) merged.projectsRoot = path.resolve(value);
    else delete merged.projectsRoot;
  }
  await writeJsonAtomic(CONFIG_FILE(), merged);
  return merged;
}
