/**
 * Attaches to one page inside the host browser and drives frame capture.
 *
 * The page contract is deliberately small: a time slider (`#scrub`), a readout
 * that prints the painted time (`#readout`) and a canvas inside `#mount`. A page
 * can override the whole thing by defining `window.__ticktoonCapture = { canvas,
 * seek }`. Nothing here knows how a film is authored.
 */
import { mkdir, writeFile } from 'node:fs/promises';
import path from 'node:path';
import { ensureBrowser, type BrowserInfo } from './browser.js';
import { CdpConnection, listTargets, type CdpTargetInfo } from './cdp.js';
import { buildFilmPayload, packageDistDir } from './project.js';
import { readWorkbenchState } from './workbench.js';
import { startFrameReceiver, type HostReceiver } from './receiver.js';

export interface SessionOptions {
  /** Project directory. When set, the host serves and compiles the film itself. */
  project?: string;
  /** Reuse a live `ticktoon workbench` page for the same project. Defaults to true. */
  reuseWorkbench?: boolean;
  /** Page that hosts the player. Ignored when `project` is set. */
  url?: string;
  /** Extra wait after the readout reaches the requested time, in ms. */
  settleDelay?: number;
  /** How long to wait for the requested time to appear in the readout. */
  settleTimeout?: number;
  /** How long to wait for the player canvas to exist. */
  readyTimeout?: number;
  /**
   * Return a session even when the initial compile fails. The workbench uses
   * this so it can stay alive, show diagnostics, and retry after a fix.
   */
  tolerateStartupError?: boolean;
  /** Where frames land. Defaults to `<project>/.ticktoon/shots`, or `<cwd>/.ticktoon/shots` without a project. */
  outDir?: string;
}

export interface Shot {
  time: number;
  path: string;
  bytes: number;
  width: number;
  height: number;
  /** Time spent inside the page seeking + encoding, excluding CDP and disk. */
  pageMs: number;
}

export interface Sheet {
  path: string;
  bytes: number;
  width: number;
  height: number;
  times: number[];
  pageMs: number;
}

interface PageResult {
  width: number;
  height: number;
  bytes: number;
  pageMs: number;
}

export type ExportPhase = 'starting' | 'rendering' | 'uploading' | 'done' | 'error';

interface ExportState {
  phase: ExportPhase;
  progress: number;
  bytes: number;
  error: string | null;
}

export interface ExportResult {
  path: string;
  bytes: number;
  seconds: number;
}

export interface ExportVideoOptions {
  /** Destination file. Defaults to `<project>/.ticktoon/exports/film-<timestamp>.mp4`, or `<cwd>` without a project. */
  path?: string;
  onProgress?: (progress: number, phase: ExportPhase) => void;
  pollInterval?: number;
  timeout?: number;
}

const DEFAULT_URL = 'http://127.0.0.1:5180/';

/** Seeks to `time`, then posts the canvas as PNG to the receiver. */
const CAPTURE_SCRIPT = `(async (p) => {
  const lockToken = typeof window.__ticktoonLock === 'function' ? await window.__ticktoonLock() : null;
  try {
  const started = performance.now();
  const adapter = window.__ticktoonCapture;
  const canvas = adapter && adapter.canvas ? adapter.canvas : document.querySelector('#mount canvas');
  if (!canvas) throw new Error('页面里找不到播放器 canvas（#mount canvas 或 window.__ticktoonCapture.canvas）');

  const seek = async (time) => {
    if (adapter && typeof adapter.seek === 'function') {
      await adapter.seek(time);
      return;
    }
    const scrub = document.querySelector('#scrub');
    const readout = document.querySelector('#readout');
    if (!scrub || !readout) throw new Error('页面里找不到 #scrub / #readout，无法定位时间');
    scrub.value = String(time);
    scrub.dispatchEvent(new Event('input', { bubbles: true }));
    const want = Number(time).toFixed(2);
    const deadline = performance.now() + p.settleTimeout;
    for (;;) {
      const text = readout.textContent || '';
      if (text.startsWith(want)) break;
      if (performance.now() > deadline) throw new Error('等待 ' + time.toFixed(2) + 's 的画面超时，当前读数：' + text);
      await new Promise((resolve) => setTimeout(resolve, 40));
    }
    if (p.settleDelay > 0) await new Promise((resolve) => setTimeout(resolve, p.settleDelay));
  };

  await seek(p.time);
  const blob = await new Promise((resolve, reject) => {
    canvas.toBlob((value) => (value ? resolve(value) : reject(new Error('canvas.toBlob 返回空'))), 'image/png');
  });
  const response = await fetch(p.endpoint + '/frame?name=' + encodeURIComponent(p.name), {
    method: 'POST',
    body: blob,
    headers: { 'content-type': 'image/png' },
  });
  if (!response.ok) throw new Error('帧回传失败：HTTP ' + response.status);
  return { width: canvas.width, height: canvas.height, bytes: blob.size, pageMs: Math.round(performance.now() - started) };
  } finally {
    if (lockToken !== null) window.__ticktoonUnlock(lockToken);
  }
})`;

/** Seeks each time, composes a contact sheet in the page, posts one JPEG. */
const SHEET_SCRIPT = `(async (p) => {
  const lockToken = typeof window.__ticktoonLock === 'function' ? await window.__ticktoonLock() : null;
  try {
  const started = performance.now();
  const adapter = window.__ticktoonCapture;
  const source = adapter && adapter.canvas ? adapter.canvas : document.querySelector('#mount canvas');
  if (!source) throw new Error('页面里找不到播放器 canvas（#mount canvas 或 window.__ticktoonCapture.canvas）');

  const seek = async (time) => {
    if (adapter && typeof adapter.seek === 'function') {
      await adapter.seek(time);
      return;
    }
    const scrub = document.querySelector('#scrub');
    const readout = document.querySelector('#readout');
    if (!scrub || !readout) throw new Error('页面里找不到 #scrub / #readout，无法定位时间');
    scrub.value = String(time);
    scrub.dispatchEvent(new Event('input', { bubbles: true }));
    const want = Number(time).toFixed(2);
    const deadline = performance.now() + p.settleTimeout;
    for (;;) {
      const text = readout.textContent || '';
      if (text.startsWith(want)) break;
      if (performance.now() > deadline) throw new Error('等待 ' + time.toFixed(2) + 's 的画面超时，当前读数：' + text);
      await new Promise((resolve) => setTimeout(resolve, 40));
    }
    if (p.settleDelay > 0) await new Promise((resolve) => setTimeout(resolve, p.settleDelay));
  };

  const cells = [];
  for (const time of p.times) {
    await seek(time);
    cells.push({ time, bitmap: await createImageBitmap(source) });
  }

  const columns = Math.max(1, p.columns || Math.ceil(Math.sqrt(cells.length)));
  const cellWidth = Math.max(64, p.cellWidth || 480);
  const aspect = source.height / source.width;
  const cellHeight = Math.round(cellWidth * aspect) + 28;
  const sheet = document.createElement('canvas');
  sheet.width = columns * cellWidth;
  sheet.height = Math.ceil(cells.length / columns) * cellHeight;
  const ctx = sheet.getContext('2d', { alpha: false });
  if (!ctx) throw new Error('无法创建联系表画布');
  ctx.fillStyle = '#11141A';
  ctx.fillRect(0, 0, sheet.width, sheet.height);
  ctx.font = '16px sans-serif';
  ctx.textBaseline = 'middle';
  for (let index = 0; index < cells.length; index += 1) {
    const cell = cells[index];
    const x = (index % columns) * cellWidth;
    const y = Math.floor(index / columns) * cellHeight;
    ctx.drawImage(cell.bitmap, x, y, cellWidth, cellHeight - 28);
    cell.bitmap.close();
    ctx.fillStyle = '#E4E9F2';
    ctx.fillText(cell.time.toFixed(3) + 's', x + 8, y + cellHeight - 14);
  }
  const blob = await new Promise((resolve, reject) => {
    sheet.toBlob((value) => (value ? resolve(value) : reject(new Error('联系表编码失败'))), 'image/jpeg', 0.86);
  });
  const response = await fetch(p.endpoint + '/frame?name=' + encodeURIComponent(p.name), {
    method: 'POST',
    body: blob,
    headers: { 'content-type': 'image/jpeg' },
  });
  if (!response.ok) throw new Error('联系表回传失败：HTTP ' + response.status);
  return { width: sheet.width, height: sheet.height, bytes: blob.size, pageMs: Math.round(performance.now() - started) };
  } finally {
    if (lockToken !== null) window.__ticktoonUnlock(lockToken);
  }
})`;

/** Starts an export in the page, polls its progress, and streams the MP4 to disk. */
const EXPORT_SCRIPT = `(p) => {
  const state = { phase: 'starting', progress: 0, bytes: 0, error: null };
  window.__ticktoonExportState = state;
  const exporter = window.__ticktoonExport;
  if (typeof exporter !== 'function') {
    state.phase = 'error';
    state.error = '页面没有暴露 window.__ticktoonExport，无法导出（见 docs/host.zh-CN.md 的页面约定）';
    return state;
  }
  void (async () => {
    try {
      state.phase = 'rendering';
      const stream = await exporter({ onProgress: (value) => { state.progress = value; } });
      const chunks = [];
      const reader = stream.getReader();
      for (;;) {
        const next = await reader.read();
        if (next.done) break;
        if (next.value) chunks.push(next.value);
      }
      const blob = new Blob(chunks, { type: 'video/mp4' });
      state.phase = 'uploading';
      const response = await fetch(p.endpoint + '/file?name=' + encodeURIComponent(p.name), {
        method: 'POST',
        body: blob,
        headers: { 'content-type': 'video/mp4' },
      });
      if (!response.ok) throw new Error('导出回传失败：HTTP ' + response.status);
      state.bytes = blob.size;
      state.phase = 'done';
    } catch (error) {
      state.phase = 'error';
      state.error = String((error && error.message) || error);
    }
  })();
  return state;
}`;

function defaultOutDir(root: string): string {
  return path.resolve(root, '.ticktoon', 'shots');
}

function exportName(): string {
  const stamp = new Date().toISOString().replace(/[:.]/g, '-').slice(0, 19);
  return `film-${stamp}.mp4`;
}

function frameName(time: number): string {
  return `frame-${Math.max(0, time).toFixed(3)}.png`;
}

function sheetName(): string {
  const stamp = new Date().toISOString().replace(/[:.]/g, '-').slice(0, 19);
  return `sheet-${stamp}.jpg`;
}

async function createPageTarget(port: number): Promise<CdpTargetInfo> {
  const response = await fetch(
    `http://127.0.0.1:${port}/json/new?${encodeURIComponent('about:blank')}`,
    { method: 'PUT', signal: AbortSignal.timeout(10000) },
  );
  if (!response.ok) throw new Error(`创建浏览器标签页失败：HTTP ${response.status}`);
  return await response.json() as CdpTargetInfo;
}

async function closePageTarget(port: number, id: string): Promise<void> {
  try {
    await fetch(`http://127.0.0.1:${port}/json/close/${encodeURIComponent(id)}`, {
      signal: AbortSignal.timeout(5000),
    });
  } catch {
    // The tab may already be closed; cleanup is best-effort.
  }
}

async function assertReachable(url: string): Promise<void> {
  try {
    const response = await fetch(url, { signal: AbortSignal.timeout(4000) });
    if (!response.ok) throw new Error(`HTTP ${response.status}`);
  } catch (error) {
    const reason = error instanceof Error ? error.message : String(error);
    throw new Error(`页面 ${url} 不可达（${reason}）。先在项目目录启动服务器，例如在 examples 里执行 npm run dev`);
  }
}

const CANVAS_READY = '!!(document.querySelector("#mount canvas") || (window.__ticktoonCapture && window.__ticktoonCapture.canvas))';
const PAGE_READY = '!!window.__ticktoonReady';

export interface FilmInfo {
  width: number;
  height: number;
  fps: number;
  duration: number;
}

export class HostSession {
  readonly browser: BrowserInfo;
  readonly url: string;
  private filmInfo: FilmInfo | null;
  private readonly connection: CdpConnection;
  private readonly receiver: HostReceiver;
  private readonly settleDelay: number;
  private readonly settleTimeout: number;
  private readonly outDir: string;
  private readonly projectDir: string;
  private readonly project: boolean;
  private readonly startupError: string | null;
  private readonly ownedTargetId: string | null;
  private closed = false;

  private constructor(
    browser: BrowserInfo,
    url: string,
    connection: CdpConnection,
    receiver: HostReceiver,
    options: SessionOptions,
    film: FilmInfo | null,
    startupError: string | null,
    ownedTargetId: string | null,
  ) {
    this.browser = browser;
    this.url = url;
    this.filmInfo = film;
    this.connection = connection;
    this.receiver = receiver;
    this.settleDelay = options.settleDelay ?? 60;
    this.settleTimeout = options.settleTimeout ?? 60000;
    this.projectDir = options.project ? path.resolve(options.project) : process.cwd();
    this.outDir = options.outDir ?? defaultOutDir(this.projectDir);
    this.project = options.project !== undefined;
    this.startupError = startupError;
    this.ownedTargetId = ownedTargetId;
  }

  static async open(options: SessionOptions = {}): Promise<HostSession> {
    const project = options.project ? path.resolve(options.project) : null;
    const readyTimeout = options.readyTimeout ?? 90000;
    let receiver: HostReceiver | null = null;
    let url: string;
    let sharedPage = false;

    if (project) {
      // A running `workbench` already owns a page for this project: reuse it
      // instead of navigating the window to a second server that dies when this
      // short-lived command exits.
      const shared = options.reuseWorkbench === false ? null : await readWorkbenchState(project);
      if (shared) {
        url = shared.url;
        sharedPage = true;
      } else {
        // One loopback port carries the page, the compiled film and the declared
        // assets, so a project needs neither a bundler nor a dev server.
        receiver = await startFrameReceiver({
          staticRoot: packageDistDir(import.meta.url),
          assetRoot: path.join(project, 'assets'),
          projectRoot: project,
          getFilm: (base) => buildFilmPayload(project, base),
        });
        url = `${receiver.url}/code-page.html`;
      }
    } else {
      url = options.url ?? process.env.TICKTOON_URL ?? DEFAULT_URL;
      await assertReachable(url);
    }

    let connection: CdpConnection | null = null;
    let ownedTargetId: string | null = null;
    let browserPort: number | null = null;
    try {
      const browser = await ensureBrowser(project ? {} : { url });
      browserPort = browser.port;
      const targets = await listTargets(browser.port);
      const pages = targets.filter((target) => target.type === 'page' && target.webSocketDebuggerUrl);

      const wanted = new URL(url);
      const prefix = `${wanted.origin}${wanted.pathname}`;
      let match: CdpTargetInfo;

      if (sharedPage) {
        const existing = pages.find((target) => target.url.startsWith(prefix));
        if (!existing) throw new Error('工作台标签页已关闭；请重新运行 npx ticktoon workbench');
        match = existing;
      } else if (project) {
        // Never navigate another project's tab. A newly launched browser gets
        // its initial about:blank tab; an existing browser gets a dedicated target.
        const initialBlank = browser.reused
          ? null
          : pages.find((target) => target.url === 'about:blank');
        match = initialBlank ?? await createPageTarget(browser.port);
        ownedTargetId = match.id;
      } else {
        const first = pages[0];
        if (!first) throw new Error('宿主浏览器里没有可用的页面 target');
        match = pages.find((target) => target.url.startsWith(prefix)) ?? first;
      }

      const wsUrl = match.webSocketDebuggerUrl
        ?? (await listTargets(browser.port)).find((target) => target.id === match.id)?.webSocketDebuggerUrl;
      if (!wsUrl) throw new Error('无法获取标签页的 CDP 地址');

      connection = await CdpConnection.open(wsUrl);
      await connection.send('Page.enable', {}, 15000);
      await connection.send('Runtime.enable', {}, 15000);
      if (!match.url.startsWith(prefix)) await connection.navigate(url, readyTimeout);

      let film: FilmInfo | null = null;
      let startupError: string | null = null;
      if (project) {
        if (sharedPage) {
          // The page already owns the workbench Player. Recompile in place so a
          // broken file fails this command without wiping the last good frame,
          // diagnostics or playback position.
          const updated = await connection.evaluate<({ ok: boolean; error?: string } & FilmInfo) | null>(
            'typeof window.__ticktoonUpdate === "function" ? window.__ticktoonUpdate() : null',
          );
          if (!updated) throw new Error('工作台页面没有 __ticktoonUpdate，无法在不破坏旧帧的情况下更新');
          if (!updated.ok) throw new Error(updated.error ?? 'film 更新失败');
          film = { width: updated.width ?? 0, height: updated.height ?? 0, fps: updated.fps ?? 0, duration: updated.duration ?? 0 };
        } else {
          // The page reports its own failure, so a compile error arrives as a
          // readable message instead of a timeout.
          await connection.waitFor(PAGE_READY, readyTimeout);
          const ready = await connection.evaluate<{ ok: boolean; error?: string } & FilmInfo>('window.__ticktoonReady');
          if (!ready?.ok) {
            startupError = ready?.error ?? '页面没有就绪';
            if (!options.tolerateStartupError) throw new Error(startupError);
          } else {
            film = { width: ready.width ?? 0, height: ready.height ?? 0, fps: ready.fps ?? 0, duration: ready.duration ?? 0 };
          }
        }
      } else {
        await connection.waitFor(CANVAS_READY, readyTimeout);
      }

      receiver ??= await startFrameReceiver();
      return new HostSession(browser, url, connection, receiver, options, film, startupError, ownedTargetId);
    } catch (error) {
      connection?.close();
      receiver?.close();
      if (ownedTargetId && browserPort) void closePageTarget(browserPort, ownedTargetId);
      throw error;
    }
  }

  /** Geometry reported by the page; null for a hand-written page. */
  get film(): FilmInfo | null {
    return this.filmInfo;
  }

  /** Initial compile error, when the workbench was opened with tolerance. */
  get initialError(): string | null {
    return this.startupError;
  }

  /**
   * Recompiles in the page and swaps the new player in only when it is ready.
   * Unlike `reload()`, a failure keeps the last good frame and playback
   * position on screen; the page owns the diagnostics.
   */
  async updateFilm(): Promise<FilmInfo | null> {
    this.assertOpen();
    if (!this.project) return this.filmInfo;
    const result = await this.connection.evaluate<({ ok: boolean; error?: string } & FilmInfo) | null>(
      'typeof window.__ticktoonUpdate === "function" ? window.__ticktoonUpdate() : null',
    );
    if (!result) {
      // A page from an older build has no in-place update hook.
      await this.reload();
      return this.filmInfo;
    }
    if (!result.ok) throw new Error(result.error ?? 'film 更新失败');
    this.filmInfo = { width: result.width ?? 0, height: result.height ?? 0, fps: result.fps ?? 0, duration: result.duration ?? 0 };
    return this.filmInfo;
  }

  /** Re-reads the geometry the page reports, after the film changed. */
  async refreshFilm(): Promise<FilmInfo | null> {
    this.assertOpen();
    if (!this.project) return this.filmInfo;
    const ready = await this.connection.evaluate<{ ok: boolean; error?: string } & FilmInfo>('window.__ticktoonReady || null');
    if (!ready?.ok) {
      this.filmInfo = null;
      return null;
    }
    this.filmInfo = { width: ready.width ?? 0, height: ready.height ?? 0, fps: ready.fps ?? 0, duration: ready.duration ?? 0 };
    return this.filmInfo;
  }

  /** Captures each time as a PNG on disk, in order. */
  async capture(times: number[], outDir?: string): Promise<Shot[]> {
    this.assertOpen();
    const dir = outDir ?? this.outDir;
    await mkdir(dir, { recursive: true });
    const shots: Shot[] = [];
    for (const time of times) {
      const name = frameName(time);
      const received = this.receiver.expect(name);
      const result = await this.connection.evaluateWith<PageResult>(CAPTURE_SCRIPT, {
        time,
        endpoint: this.receiver.url,
        name,
        settleDelay: this.settleDelay,
        settleTimeout: this.settleTimeout,
      });
      const buffer = await received;
      const file = path.join(dir, name);
      await writeFile(file, buffer);
      shots.push({ time, path: file, bytes: buffer.length, width: result.width, height: result.height, pageMs: result.pageMs });
    }
    return shots;
  }

  /** Captures several times and returns one contact sheet JPEG. */
  async sheet(times: number[], options: { columns?: number; cellWidth?: number; outDir?: string } = {}): Promise<Sheet> {
    this.assertOpen();
    if (!times.length) throw new Error('sheet 需要至少一个时间点');
    const dir = options.outDir ?? this.outDir;
    await mkdir(dir, { recursive: true });
    const name = sheetName();
    const received = this.receiver.expect(name);
    const result = await this.connection.evaluateWith<PageResult>(SHEET_SCRIPT, {
      times,
      endpoint: this.receiver.url,
      name,
      columns: options.columns ?? 0,
      cellWidth: options.cellWidth ?? 0,
      settleDelay: this.settleDelay,
      settleTimeout: this.settleTimeout,
    });
    const buffer = await received;
    const file = path.join(dir, name);
    await writeFile(file, buffer);
    return { path: file, bytes: buffer.length, width: result.width, height: result.height, times, pageMs: result.pageMs };
  }

  /**
   * Renders the whole film to MP4 inside the page and streams it to disk.
   * Requires the page to expose `window.__ticktoonExport`.
   */
  async exportVideo(options: ExportVideoOptions = {}): Promise<ExportResult> {
    this.assertOpen();
    const destination = options.path ?? path.resolve(this.projectDir, '.ticktoon', 'exports', exportName());
    await mkdir(path.dirname(destination), { recursive: true });
    const name = path.basename(destination);
    const received = this.receiver.expectFile(name, destination);
    const started = Date.now();

    await this.connection.evaluateWith(EXPORT_SCRIPT, { endpoint: this.receiver.url, name });

    const deadline = started + (options.timeout ?? 15 * 60 * 1000);
    for (;;) {
      const state = await this.connection.evaluate<ExportState | null>('window.__ticktoonExportState || null', { timeout: 30000 });
      if (!state) throw new Error('页面没有开始导出');
      if (state.phase === 'error') throw new Error(state.error ?? '导出失败');
      options.onProgress?.(state.progress, state.phase);
      if (state.phase === 'done') break;
      if (Date.now() > deadline) throw new Error('导出超时');
      await new Promise((resolve) => setTimeout(resolve, options.pollInterval ?? 300));
    }

    const bytes = await received;
    return { path: destination, bytes, seconds: Math.round((Date.now() - started) / 100) / 10 };
  }

  /** Re-runs the page after the film changed; the browser itself stays up. */
  async reload(timeout = 90000): Promise<void> {
    this.assertOpen();
    await this.connection.reload(timeout);
    await this.connection.waitFor(this.project ? PAGE_READY : CANVAS_READY, timeout);
    if (this.project) {
      const ready = await this.connection.evaluate<{ ok: boolean; error?: string }>('window.__ticktoonReady');
      if (!ready?.ok) throw new Error(ready?.error ?? '页面重新加载后没有就绪');
    }
  }

  private assertOpen(): void {
    if (this.closed) throw new Error('会话已关闭');
  }

  /** Drops this session and closes the target created for it. */
  async close(): Promise<void> {
    if (this.closed) return;
    this.closed = true;
    this.receiver.close();
    this.connection.close();
    if (this.ownedTargetId) await closePageTarget(this.browser.port, this.ownedTargetId);
  }
}

export function openSession(options: SessionOptions = {}): Promise<HostSession> {
  return HostSession.open(options);
}
