/**
 * The ticktoon host browser: one profile, one port, one window.
 *
 * Every call reuses the same Chrome instance. Because an agent invokes us from a
 * fresh Node process each time, the singleton cannot live in module memory: it
 * lives in `<TICKTOON_HOME>/browser.json` and is discovered by probing the
 * DevTools port. Never spawn before probing — Chrome forwards a second launch on
 * the same `--user-data-dir` to the running instance and exits, silently ignoring
 * the requested debugging port.
 */
import { spawn, spawnSync, type ChildProcess } from 'node:child_process';
import { existsSync } from 'node:fs';
import { mkdir, mkdtemp, open, readFile, rename, rm, stat, writeFile } from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { CdpConnection } from './cdp.js';

export interface BrowserState {
  port: number;
  profileDir: string;
  startedAt: string;
}

export interface BrowserInfo extends BrowserState {
  endpoint: string;
  reused: boolean;
  version: string;
}

export interface EnsureBrowserOptions {
  url?: string;
  startupTimeout?: number;
}

interface DevToolsVersion {
  Browser?: string;
  webSocketDebuggerUrl?: string;
}

const HOME_DIR = (): string => process.env.TICKTOON_HOME ?? path.join(os.homedir(), '.ticktoon');
const STATE_FILE = (): string => path.join(HOME_DIR(), 'browser.json');
const PROFILE_DIR = (): string => path.join(HOME_DIR(), 'chrome-profile');

const sleep = (ms: number): Promise<void> => new Promise((resolve) => setTimeout(resolve, ms));

/** Resolves the local Chrome binary; TICKTOON_CHROME_PATH / CHROME_PATH win. */
export function findChrome(env: NodeJS.ProcessEnv = process.env): string {
  const explicit = env.TICKTOON_CHROME_PATH ?? env.CHROME_PATH;
  if (explicit) {
    if (!existsSync(explicit)) throw new Error(`TICKTOON_CHROME_PATH 指向的 Chrome 不存在：${explicit}`);
    return explicit;
  }
  const candidates: string[] = [];
  if (process.platform === 'win32') {
    const roots = [
      env.ProgramFiles ?? 'C:\\Program Files',
      env['ProgramFiles(x86)'] ?? 'C:\\Program Files (x86)',
      env.LOCALAPPDATA ?? path.join(env.USERPROFILE ?? '', 'AppData', 'Local'),
    ];
    for (const root of roots) candidates.push(path.join(root, 'Google', 'Chrome', 'Application', 'chrome.exe'));
  } else if (process.platform === 'darwin') {
    candidates.push(
      '/Applications/Google Chrome.app/Contents/MacOS/Google Chrome',
      path.join(os.homedir(), 'Applications', 'Google Chrome.app', 'Contents', 'MacOS', 'Google Chrome'),
    );
  } else {
    for (const command of ['google-chrome', 'google-chrome-stable', 'chromium', 'chromium-browser']) {
      const found = which(command);
      if (found) candidates.push(found);
    }
  }
  const hit = candidates.find((candidate) => existsSync(candidate));
  if (!hit) throw new Error('未找到本机 Chrome，请安装 Google Chrome 或设置 TICKTOON_CHROME_PATH');
  return hit;
}

function which(command: string): string | null {
  const paths = (process.env.PATH ?? '').split(path.delimiter);
  for (const dir of paths) {
    if (!dir) continue;
    const candidate = path.join(dir, command);
    if (existsSync(candidate)) return candidate;
  }
  return null;
}

export async function readBrowserState(): Promise<BrowserState | null> {
  try {
    const raw = await readFile(STATE_FILE(), 'utf8');
    const parsed = JSON.parse(raw) as Partial<BrowserState>;
    if (typeof parsed.port !== 'number' || !Number.isFinite(parsed.port)) return null;
    return {
      port: parsed.port,
      profileDir: parsed.profileDir ?? PROFILE_DIR(),
      startedAt: parsed.startedAt ?? '',
    };
  } catch {
    return null;
  }
}

async function writeBrowserState(state: BrowserState): Promise<void> {
  await mkdir(HOME_DIR(), { recursive: true });
  const temp = `${STATE_FILE()}.${process.pid}.tmp`;
  await writeFile(temp, `${JSON.stringify(state, null, 2)}\n`, 'utf8');
  await rename(temp, STATE_FILE());
}

function hasErrorCode(error: unknown, code: string): boolean {
  return Boolean(error && typeof error === 'object' && 'code' in error && error.code === code);
}

function processAlive(pid: number): boolean {
  try {
    process.kill(pid, 0);
    return true;
  } catch (error) {
    return hasErrorCode(error, 'EPERM');
  }
}

/**
 * Serializes cold starts across CLI processes. Chrome's profile lock usually
 * merges a second launch, but relying on that lets both processes delete
 * DevToolsActivePort and race on the state file.
 */
async function acquireLaunchLock(timeout: number): Promise<() => Promise<void>> {
  const lockPath = path.join(HOME_DIR(), 'browser.lock');
  const deadline = Date.now() + Math.max(timeout, 30000) + 30000;
  for (;;) {
    try {
      const handle = await open(lockPath, 'wx');
      await handle.writeFile(JSON.stringify({ pid: process.pid, startedAt: new Date().toISOString() }), 'utf8');
      await handle.close();
      return async () => {
        await rm(lockPath, { force: true });
      };
    } catch (error) {
      if (!hasErrorCode(error, 'EEXIST')) throw error;
    }

    try {
      const raw = JSON.parse(await readFile(lockPath, 'utf8')) as { pid?: number };
      if (Number.isInteger(raw.pid) && !processAlive(raw.pid as number)) await rm(lockPath, { force: true });
      else {
        const info = await stat(lockPath);
        if (Date.now() - info.mtimeMs > 120000) await rm(lockPath, { force: true });
      }
    } catch (error) {
      if (hasErrorCode(error, 'ENOENT')) continue;
      // A partially written lock from a crashed writer is treated as stale.
      if (error instanceof SyntaxError) await rm(lockPath, { force: true });
    }

    if (Date.now() > deadline) throw new Error('等待另一个 Ticktoon 进程启动 Chrome 超时');
    await sleep(120);
  }
}

async function clearBrowserState(): Promise<void> {
  await rm(STATE_FILE(), { force: true });
}

/** Probes the DevTools endpoint; returns null when nothing is listening. */
export async function probeBrowser(port: number, timeout = 1200): Promise<DevToolsVersion | null> {
  try {
    const response = await fetch(`http://127.0.0.1:${port}/json/version`, { signal: AbortSignal.timeout(timeout) });
    if (!response.ok) return null;
    return await response.json() as DevToolsVersion;
  } catch {
    return null;
  }
}

function buildArgs(profileDir: string, url: string | undefined, options: { headless?: boolean } = {}): string[] {
  const args = [
    '--remote-debugging-port=0',
    `--user-data-dir=${profileDir}`,
    '--no-first-run',
    '--no-default-browser-check',
    '--disable-default-apps',
    '--disable-sync',
    '--disable-background-networking',
    '--disable-component-update',
    '--disable-background-timer-throttling',
    '--disable-backgrounding-occluded-windows',
    '--disable-renderer-backgrounding',
    '--disable-features=Translate,MediaRouter,OptimizationHints',
    '--hide-scrollbars',
    '--autoplay-policy=no-user-gesture-required',
    '--enable-features=MediaCodec',
    '--window-size=1440,900',
  ];
  if (options.headless) {
    // Headless "new" keeps the real GPU path (WebGL / WebCodecs), so frames
    // and exports match the headed workbench without a visible window.
    args.push('--headless=new');
  }
  if (url) {
    // Open a normal tab: the workbench is a browser product, not a chromeless
    // app window. A normal tab also has the File System Access API available
    // for page-side export.
    args.push(url);
  } else if (!options.headless) {
    args.push('about:blank');
  }
  return args;
}

async function waitForPort(profileDir: string, timeout: number, child?: ChildProcess): Promise<number> {
  const portFile = path.join(profileDir, 'DevToolsActivePort');
  const deadline = Date.now() + timeout;
  for (;;) {
    if (existsSync(portFile)) {
      const text = await readFile(portFile, 'utf8').catch(() => '');
      const first = text.trim().split(/\r?\n/)[0];
      if (first && /^\d+$/.test(first)) return Number(first);
    }
    if (child && child.exitCode !== null) {
      throw new Error(`Chrome 启动失败并提前退出（退出码 ${child.exitCode}）`);
    }
    if (Date.now() > deadline) {
      throw new Error(`Chrome 启动超时：DevTools 端口在 ${timeout}ms 内未就绪`);
    }
    await sleep(60);
  }
}

async function reuseBrowser(): Promise<BrowserInfo | null> {
  const existing = await readBrowserState();
  if (!existing) return null;
  const info = await probeBrowser(existing.port);
  if (!info) {
    await clearBrowserState();
    return null;
  }
  return {
    ...existing,
    endpoint: `http://127.0.0.1:${existing.port}`,
    reused: true,
    version: info.Browser ?? '',
  };
}

/** Returns the running host browser, spawning it only when nothing answers. */
export async function ensureBrowser(options: EnsureBrowserOptions = {}): Promise<BrowserInfo> {
  const startupTimeout = options.startupTimeout ?? 30000;

  const reused = await reuseBrowser();
  if (reused) return reused;

  await mkdir(HOME_DIR(), { recursive: true });
  const releaseLock = await acquireLaunchLock(startupTimeout);
  try {
    // Another process may have finished launching while we waited for the lock.
    const afterLock = await reuseBrowser();
    if (afterLock) return afterLock;

    const dir = PROFILE_DIR();
    await mkdir(dir, { recursive: true });
    // A stale DevToolsActivePort from a previous run would report a dead port.
    await rm(path.join(dir, 'DevToolsActivePort'), { force: true });

    const executable = findChrome();
    const child = spawn(executable, buildArgs(dir, options.url), {
      detached: true,
      stdio: 'ignore',
    });
    child.unref();

    const port = await waitForPort(dir, startupTimeout);
    const info = await probeBrowser(port, 5000);
    if (!info) throw new Error(`Chrome 已在 ${port} 上启动，但 DevTools 端点不可达`);

    const state: BrowserState = {
      port,
      profileDir: dir,
      startedAt: new Date().toISOString(),
    };
    await writeBrowserState(state);
    return { ...state, endpoint: `http://127.0.0.1:${port}`, reused: false, version: info.Browser ?? '' };
  } finally {
    await releaseLock();
  }
}

export interface EphemeralBrowser {
  info: BrowserInfo;
  /** Closes the browser and removes its throwaway profile directory. Idempotent. */
  close(): Promise<void>;
}

function killTree(pid: number): void {
  if (process.platform === 'win32') {
    spawnSync('taskkill', ['/pid', String(pid), '/T', '/F'], { stdio: 'ignore', windowsHide: true });
    return;
  }
  try {
    // On POSIX the headless child is a process-group leader; -pid kills the tree.
    process.kill(-pid, 'SIGKILL');
  } catch {
    try {
      process.kill(pid, 'SIGKILL');
    } catch {
      // Already gone.
    }
  }
}

/**
 * Starts a throwaway headless Chrome with its own profile directory and
 * DevTools port, for one batch session (shot / sheet / render). It never
 * reads or writes browser.json and never touches the shared workbench window.
 *
 * The caller owns the returned browser and must call `close()` (HostSession
 * does this in its own `close()`); a crash path still kills the process tree
 * from a synchronous `exit` hook, leaving only the temp dir behind.
 */
export async function launchHeadlessBrowser(startupTimeout = 30000): Promise<EphemeralBrowser> {
  const dir = await mkdtemp(path.join(os.tmpdir(), 'ticktoon-headless-'));
  let child: ChildProcess | null = null;
  let port: number | null = null;
  let closed = false;

  function onExit(): void {
    if (closed || !child?.pid) return;
    closed = true;
    if (processAlive(child.pid)) killTree(child.pid);
  }

  const close = async (): Promise<void> => {
    if (closed) return;
    closed = true;
    process.off('exit', onExit);

    // Graceful shutdown through CDP so Chrome releases its profile lock.
    if (port !== null) {
      const info = await probeBrowser(port, 800);
      if (info?.webSocketDebuggerUrl) {
        const connection = await CdpConnection.open(info.webSocketDebuggerUrl, 3000).catch(() => null);
        if (connection) {
          await connection.send('Browser.close', {}, 3000).catch(() => undefined);
          connection.close();
        }
      }
      for (let attempt = 0; attempt < 30; attempt += 1) {
        if (!(await probeBrowser(port, 300))) break;
        await sleep(100);
      }
    }

    const pid = child?.pid;
    if (pid && processAlive(pid)) {
      killTree(pid);
      for (let attempt = 0; attempt < 30 && processAlive(pid); attempt += 1) await sleep(100);
    }

    // Windows keeps profile files locked for a moment after the browser exits.
    for (let attempt = 0; attempt < 20; attempt += 1) {
      try {
        await rm(dir, { recursive: true, force: true });
        break;
      } catch {
        await sleep(150);
      }
    }
  };

  try {
    const executable = findChrome();
    child = spawn(executable, buildArgs(dir, undefined, { headless: true }), {
      stdio: 'ignore',
      windowsHide: true,
      ...(process.platform === 'win32' ? {} : { detached: true }),
    });
    process.once('exit', onExit);
    port = await waitForPort(dir, startupTimeout, child);
    const info = await probeBrowser(port, 5000);
    if (!info) throw new Error(`无头 Chrome 已在 ${port} 上启动，但 DevTools 端点不可达`);
    return {
      info: {
        port,
        profileDir: dir,
        startedAt: new Date().toISOString(),
        endpoint: `http://127.0.0.1:${port}`,
        reused: false,
        version: info.Browser ?? '',
      },
      close,
    };
  } catch (error) {
    await close().catch(() => undefined);
    throw error;
  }
}

/**
 * Closes a headless browser recorded in workbench state and removes its
 * throwaway profile. Needed when the owning workbench was terminated without
 * running its own cleanup (for example TerminateProcess on Windows, which
 * skips JS exit handlers).
 */
export async function closeDetachedHeadlessBrowser(port: number, profileDir?: string): Promise<void> {
  if (Number.isInteger(port) && port > 0) {
    const info = await probeBrowser(port, 800);
    if (info?.webSocketDebuggerUrl) {
      const connection = await CdpConnection.open(info.webSocketDebuggerUrl, 3000).catch(() => null);
      if (connection) {
        await connection.send('Browser.close', {}, 3000).catch(() => undefined);
        connection.close();
      }
      for (let attempt = 0; attempt < 30; attempt += 1) {
        if (!(await probeBrowser(port, 300))) break;
        await sleep(100);
      }
    }
  }
  if (profileDir && path.basename(profileDir).startsWith('ticktoon-headless-')) {
    for (let attempt = 0; attempt < 20; attempt += 1) {
      try {
        await rm(profileDir, { recursive: true, force: true });
        break;
      } catch {
        await sleep(150);
      }
    }
  }
}

/** Closes the host browser through CDP, then forgets it. */
export async function shutdownBrowser(): Promise<boolean> {
  const state = await readBrowserState();
  if (!state) return false;
  const info = await probeBrowser(state.port);
  if (info?.webSocketDebuggerUrl) {
    const connection = await CdpConnection.open(info.webSocketDebuggerUrl, 5000).catch(() => null);
    if (connection) {
      await connection.send('Browser.close', {}, 5000).catch(() => undefined);
      connection.close();
      for (let attempt = 0; attempt < 40; attempt += 1) {
        if (!(await probeBrowser(state.port, 500))) break;
        await sleep(100);
      }
    }
  }
  await clearBrowserState();
  return true;
}

export interface BrowserStatus {
  running: boolean;
  state: BrowserState | null;
  version: string;
  endpoint: string | null;
}

export async function browserStatus(): Promise<BrowserStatus> {
  const state = await readBrowserState();
  if (!state) return { running: false, state: null, version: '', endpoint: null };
  const info = await probeBrowser(state.port);
  return {
    running: Boolean(info),
    state,
    version: info?.Browser ?? '',
    endpoint: `http://127.0.0.1:${state.port}`,
  };
}
