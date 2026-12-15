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
import { spawn } from 'node:child_process';
import { existsSync } from 'node:fs';
import { mkdir, readFile, rm, writeFile } from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { CdpConnection } from './cdp.js';

export interface BrowserState {
  port: number;
  profileDir: string;
  mode: 'headed' | 'headless';
  startedAt: string;
}

export interface BrowserInfo extends BrowserState {
  endpoint: string;
  reused: boolean;
  version: string;
}

export interface EnsureBrowserOptions {
  url?: string;
  headless?: boolean;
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
      mode: parsed.mode === 'headless' ? 'headless' : 'headed',
      startedAt: parsed.startedAt ?? '',
    };
  } catch {
    return null;
  }
}

async function writeBrowserState(state: BrowserState): Promise<void> {
  await mkdir(HOME_DIR(), { recursive: true });
  await writeFile(STATE_FILE(), `${JSON.stringify(state, null, 2)}\n`, 'utf8');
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

function buildArgs(profileDir: string, headless: boolean, url: string | undefined): string[] {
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
  if (headless) {
    args.push('--headless=new', '--no-sandbox', '--disable-dev-shm-usage');
    args.push('--use-angle=swiftshader', '--enable-unsafe-swiftshader');
    args.push(url ?? 'about:blank');
  } else if (url) {
    // Open a normal tab: the workbench is a browser product, not a chromeless
    // app window. A normal tab also has the File System Access API available
    // for page-side export.
    args.push(url);
  } else {
    args.push('about:blank');
  }
  return args;
}

async function waitForPort(profileDir: string, timeout: number): Promise<number> {
  const portFile = path.join(profileDir, 'DevToolsActivePort');
  const deadline = Date.now() + timeout;
  for (;;) {
    if (existsSync(portFile)) {
      const text = await readFile(portFile, 'utf8').catch(() => '');
      const first = text.trim().split(/\r?\n/)[0];
      if (first && /^\d+$/.test(first)) return Number(first);
    }
    if (Date.now() > deadline) {
      throw new Error(`Chrome 启动超时：DevTools 端口在 ${timeout}ms 内未就绪`);
    }
    await sleep(60);
  }
}

/** Returns the running host browser, spawning it only when nothing answers. */
export async function ensureBrowser(options: EnsureBrowserOptions = {}): Promise<BrowserInfo> {
  const headless = options.headless ?? false;
  const startupTimeout = options.startupTimeout ?? 30000;

  const existing = await readBrowserState();
  if (existing) {
    const info = await probeBrowser(existing.port);
    if (info) {
      const requested = headless ? 'headless' : 'headed';
      if (existing.mode !== requested) {
        throw new Error(
          `宿主浏览器当前是 ${existing.mode}，本次请求需要 ${requested}。\nfix: 先运行 npx ticktoon close，再重试`,
        );
      }
      return {
        ...existing,
        endpoint: `http://127.0.0.1:${existing.port}`,
        reused: true,
        version: info.Browser ?? '',
      };
    }
    await clearBrowserState();
  }

  const dir = PROFILE_DIR();
  await mkdir(dir, { recursive: true });
  // A stale DevToolsActivePort from a previous run would report a dead port.
  await rm(path.join(dir, 'DevToolsActivePort'), { force: true });

  const executable = findChrome();
  const child = spawn(executable, buildArgs(dir, headless, options.url), {
    detached: true,
    stdio: 'ignore',
    // Headed mode must be able to show its window; hiding it would defeat the point.
    windowsHide: headless,
  });
  child.unref();

  const port = await waitForPort(dir, startupTimeout);
  const info = await probeBrowser(port, 5000);
  if (!info) throw new Error(`Chrome 已在 ${port} 上启动，但 DevTools 端点不可达`);

  const state: BrowserState = {
    port,
    profileDir: dir,
    mode: headless ? 'headless' : 'headed',
    startedAt: new Date().toISOString(),
  };
  await writeBrowserState(state);
  return { ...state, endpoint: `http://127.0.0.1:${port}`, reused: false, version: info.Browser ?? '' };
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
