/**
 * The engine's own workbench page.
 *
 * `ticktoon workbench` / `shot` / `render` need a page that holds the film's
 * canvas, but the author should never have to write one: this page asks the host
 * for the compiled film, builds a `Player` from it, and provides playback plus
 * the automation hooks (`__ticktoonCapture`, `__ticktoonExport`,
 * `__ticktoonUpdate`) the host drives. There is no bundler, no dev server and no
 * page contract to satisfy.
 */
import { Player } from '../src/player.js';
import { exportFilm } from '../src/io/export.js';
import { PreviewAudioMixer } from '../src/io/audio-preview.js';
import { createPreviewAudioSink, type PreviewAudioSink } from '../src/io/media/procedural-audio.js';
import { VideoFrameCache } from '../src/io/media/video-frame-cache.js';
import { validateFilm } from '../src/runtime/validate.js';
import type { RuntimeFilm } from '../src/protocol.js';
import type { ThreeModule } from '../src/film/three-layer.js';
import { filmMayUseThree, loadThree } from './three-loader.js';

const mount = document.getElementById('mount') as HTMLDivElement;
const statusLabel = document.getElementById('status') as HTMLSpanElement;
const errorLabel = document.getElementById('error') as HTMLSpanElement;
const projectSelect = document.getElementById('project-select') as HTMLSelectElement;
/** Served project folder name; used to name exports after the project. */
let projectName = '';
/** Served project folder path; shown in Overview so it can be copied. */
let projectDir = '';
const reloadButton = document.getElementById('reload') as HTMLButtonElement;
const localeButton = document.getElementById('locale') as HTMLButtonElement;
const diagnosticsLabel = document.getElementById('diagnostics') as HTMLPreElement;
const playButton = document.getElementById('play') as HTMLButtonElement;
const previousButton = document.getElementById('prev') as HTMLButtonElement;
const nextButton = document.getElementById('next') as HTMLButtonElement;
const seekInput = document.getElementById('seek') as HTMLInputElement;
const timeLabel = document.getElementById('time') as HTMLSpanElement;
const controls = document.getElementById('controls') as HTMLDivElement;
const saveFrameButton = document.getElementById('save-frame') as HTMLButtonElement;
const exportButton = document.getElementById('export') as HTMLButtonElement;
const annotateButton = document.getElementById('annotate') as HTMLButtonElement;
const ink = document.getElementById('annotation-ink') as HTMLCanvasElement;
const inkContext = ink.getContext('2d');
const annotationCompose = document.getElementById('annotation-compose') as HTMLDivElement;
const annotationText = document.getElementById('annotation-text') as HTMLInputElement;
const annotationSaveButton = document.getElementById('annotation-save') as HTMLButtonElement;
const annotationCancelButton = document.getElementById('annotation-cancel') as HTMLButtonElement;
const annotationGuide = document.getElementById('annotation-guide') as HTMLDivElement;
const annotationExpandButton = document.getElementById('annotation-expand') as HTMLButtonElement;
const annotationCopyButton = document.getElementById('annotation-copy') as HTMLButtonElement;
const annotationList = document.getElementById('annotation-list') as HTMLDivElement;
const annotationCount = document.getElementById('annotation-count') as HTMLSpanElement;
const annotationTabCount = document.getElementById('annotation-tab-count') as HTMLSpanElement;
const showResolvedInput = document.getElementById('show-resolved') as HTMLInputElement;
const audioList = document.getElementById('audio-list') as HTMLDivElement;
const cueList = document.getElementById('cue-list') as HTMLDivElement;
const audioTabCount = document.getElementById('audio-tab-count') as HTMLSpanElement;
const cueTabCount = document.getElementById('cues-tab-count') as HTMLSpanElement;
const diagnosticsTab = document.getElementById('diagnostics-tab') as HTMLButtonElement;
const diagnosticsTabCount = document.getElementById('diagnostics-tab-count') as HTMLSpanElement;
const tabButtons = Array.from(document.querySelectorAll<HTMLButtonElement>('#side-tabs button[data-tab]'));
const tabPanels = Array.from(document.querySelectorAll<HTMLElement>('.tab-panel'));
const infoSize = document.getElementById('info-size') as HTMLSpanElement;
const infoFps = document.getElementById('info-fps') as HTMLSpanElement;
const infoDuration = document.getElementById('info-duration') as HTMLSpanElement;
const infoFrames = document.getElementById('info-frames') as HTMLSpanElement;
const infoCurrent = document.getElementById('info-current') as HTMLSpanElement;
const infoAudio = document.getElementById('info-audio') as HTMLSpanElement;
const infoCues = document.getElementById('info-cues') as HTMLSpanElement;
const infoAnnotations = document.getElementById('info-annotations') as HTMLSpanElement;
const infoResources = document.getElementById('info-resources') as HTMLSpanElement;
const infoProject = document.getElementById('info-project') as HTMLButtonElement;
const setCoverButton = document.getElementById('set-cover') as HTMLButtonElement;

type Locale = 'en' | 'zh';
type Vars = Record<string, string | number>;

const en = {
  'status.loadingFilm': 'Loading film…',
  'status.chooseProject': 'Choose a project to start',
  'status.noProjects': 'No projects found — set a parent folder with npx ticktoon config --projects-root, or create one with npx ticktoon init',
  'status.initializing': 'Loading assets and initializing…',
  'status.compileFailed': 'Compile failed',
  'status.startFailed': 'Start failed',
  'status.runtimeError': 'Runtime error',
  'status.compileFailedKeep': 'Compile failed; keeping last frame',
  'status.updateFailedKeep': 'Update failed; keeping last frame',
  'error.seeDiagnostics': 'See diagnostics',
  'error.serverGone': 'Studio server disconnected — run npx ticktoon workbench . again and open its new URL.',
  'error.audioPlayback': 'Audio playback failed: {message}',
  'aria.projectSelect': 'Select project',
  'project.choose': 'Choose a project…',
  'project.switching': 'Switching project…',
  'project.switchFailed': 'Could not switch project: {message}',
  'aria.annotationCanvas': 'Annotation canvas',
  'controls.prevFrame': '−1 frame',
  'controls.nextFrame': '+1 frame',
  'side.title': 'Studio',
  'action.annotate': 'Annotate changes',
  'action.saveFrame': 'Save frame',
  'action.setCover': 'Set current frame as cover',
  'action.setCoverReplace': 'Replace {file} with this frame',
  'action.export': 'Export MP4',
  'action.reload': 'Reload',
  'status.reloading': 'Recompiling…',
  'status.savedTo': 'Saved to {path}',
  'status.coverSaved': 'Cover saved to {path}',
  'status.coverConfirm': '{file} already exists — click again to replace it',
  'status.projectCopied': 'Project path copied',
  'tab.overview': 'Overview',
  'tab.audio': 'Audio',
  'tab.cues': 'Captions',
  'tab.annotations': 'Annotations',
  'tab.diagnostics': 'Diagnostics',
  'info.size': 'Size',
  'info.fps': 'Frame rate',
  'info.duration': 'Duration',
  'info.frames': 'Total frames',
  'info.current': 'Current',
  'info.audio': 'Audio',
  'info.cues': 'Captions',
  'info.annotations': 'Annotations',
  'info.resources': 'Cache',
  'info.project': 'Project',
  'info.projectCopy': 'Copy project folder path',
  'info.projectCopyFailed': 'Could not copy the path — select it and press Ctrl+C',
  'annotation.title': 'Annotations',
  'annotation.showResolved': 'Show resolved',
  'annotation.placeholder': 'Describe what should change, e.g. move the title 40px right',
  'annotation.save': 'Save annotation',
  'annotation.cancel': 'Cancel',
  'annotation.guide': 'After saving, return to the Agent chat and copy this instruction.',
  'annotation.agentCommand': 'Read the open annotations in this project: run npx ticktoon feedback --json. Inspect each snapshot, update film.ts, and resolve each item with npx ticktoon feedback resolve <id>.',
  'annotation.copy': 'Copy for Agent',
  'annotation.expand': 'Show',
  'annotation.collapse': 'Hide',
  'annotation.copied': 'Copied',
  'annotation.copyFailed': 'Copy failed; select the instruction manually',
  'annotation.open': '{count} open',
  'annotation.total': '{open} open / {total} total',
  'annotation.empty': 'No annotations yet. Click Annotate changes, draw on the frame, describe the issue and save.',
  'annotation.statusOpen': 'Open',
  'annotation.statusResolved': 'Resolved',
  'annotation.statusDismissed': 'Dismissed',
  'annotation.noDescription': '(no description)',
  'annotation.resolve': 'Resolve',
  'annotation.dismiss': 'Dismiss',
  'annotation.reopen': 'Reopen',
  'annotation.delete': 'Delete',
  'annotation.imageAlt': 'Annotation at t={time}s',
  'annotation.imageTitle': 'Jump to this time',
  'audio.empty': 'No audio declared.',
  'audio.volume': 'volume {value}',
  'audio.fadeIn': 'fadeIn {value}s',
  'audio.fadeOut': 'fadeOut {value}s',
  'cue.empty': 'No caption cues declared.',
  'cue.chars': '{count} character timings',
  'cue.whole': 'whole-line timing',
  'cue.emptyText': '(empty caption)',
  'export.preparing': 'Preparing export…',
  'export.progress': 'Exporting {percent}%',
  'export.saving': 'Saving…',
  'export.done': 'Export complete',
  'export.failed': 'Export failed',
  'export.idle': 'Export MP4',
  'current': 'frame {frame} · {time} s',
  'status.ready': '{width}×{height} · {fps} fps · frame {frame} / {total}',
  'resources': '{bytes} · hit {hits} · miss {misses} · evict {evictions}',
  'locale.switch': 'Switch language',
} as const;

type MessageKey = keyof typeof en;

const zh: Record<MessageKey, string> = {
  'status.loadingFilm': '读取 film…',
  'status.chooseProject': '请选择项目开始',
  'status.noProjects': '未找到项目：先用 npx ticktoon config --projects-root 设置父目录，或用 npx ticktoon init 新建项目',
  'status.initializing': '加载资源并初始化…',
  'status.compileFailed': '编译失败',
  'status.startFailed': '启动失败',
  'status.runtimeError': '运行出错',
  'status.compileFailedKeep': '编译失败，保留上一帧',
  'status.updateFailedKeep': '更新失败，保留上一帧',
  'error.seeDiagnostics': '见诊断',
  'error.serverGone': '工作台服务已断开，请重新运行 npx ticktoon workbench . 并打开新地址',
  'error.audioPlayback': '音频播放失败：{message}',
  'aria.projectSelect': '选择项目',
  'project.choose': '选择项目…',
  'project.switching': '切换项目中…',
  'project.switchFailed': '切换项目失败：{message}',
  'aria.annotationCanvas': '圈注画布',
  'controls.prevFrame': '−1 帧',
  'controls.nextFrame': '+1 帧',
  'side.title': '工作台',
  'action.annotate': '圈注修改点',
  'action.saveFrame': '保存当前帧',
  'action.setCover': '把当前帧设为封面',
  'action.setCoverReplace': '用当前帧替换 {file}',
  'action.export': '导出 MP4',
  'action.reload': '重新加载',
  'status.reloading': '重新编译中…',
  'status.savedTo': '已保存到 {path}',
  'status.coverSaved': '封面已保存到 {path}',
  'status.coverConfirm': '{file} 已存在，再点一次替换',
  'status.projectCopied': '已复制项目目录路径',
  'tab.overview': '概览',
  'tab.audio': '音频',
  'tab.cues': '字幕',
  'tab.annotations': '圈注',
  'tab.diagnostics': '诊断',
  'info.size': '尺寸',
  'info.fps': '帧率',
  'info.duration': '时长',
  'info.frames': '总帧数',
  'info.current': '当前',
  'info.audio': '音频',
  'info.cues': '字幕',
  'info.annotations': '圈注',
  'info.resources': '缓存',
  'info.project': '项目',
  'info.projectCopy': '复制项目目录路径',
  'info.projectCopyFailed': '复制失败，请选中路径后按 Ctrl+C',
  'annotation.title': '圈注',
  'annotation.showResolved': '显示已处理',
  'annotation.placeholder': '描述要改什么，例如：标题应该再往右 40px',
  'annotation.save': '保存圈注',
  'annotation.cancel': '取消',
  'annotation.guide': '保存后回到 Agent 对话页，复制指令让 Agent 开始修改。',
  'annotation.agentCommand': '请读取本项目未处理的圈注：运行 npx ticktoon feedback --json。逐条查看截图并修改 film.ts，完成后用 npx ticktoon feedback resolve <id> 标记为已解决。',
  'annotation.copy': '复制给 Agent',
  'annotation.expand': '展开',
  'annotation.collapse': '收起',
  'annotation.copied': '已复制',
  'annotation.copyFailed': '复制失败，请手动选择指令',
  'annotation.open': '{count} 条未处理',
  'annotation.total': '{open} 未处理 / {total} 总计',
  'annotation.empty': '还没有圈注。点“圈注修改点”在画面上画一笔，写下问题后保存。',
  'annotation.statusOpen': '未处理',
  'annotation.statusResolved': '已解决',
  'annotation.statusDismissed': '已忽略',
  'annotation.noDescription': '（无描述）',
  'annotation.resolve': '解决',
  'annotation.dismiss': '忽略',
  'annotation.reopen': '重开',
  'annotation.delete': '删除',
  'annotation.imageAlt': 't={time}s 的圈注',
  'annotation.imageTitle': '点击跳转到该时刻',
  'audio.empty': '没有声明音频。',
  'audio.volume': 'volume {value}',
  'audio.fadeIn': 'fadeIn {value}s',
  'audio.fadeOut': 'fadeOut {value}s',
  'cue.empty': '没有声明字幕 cue。',
  'cue.chars': '{count} 个逐字时间',
  'cue.whole': '整句时间',
  'cue.emptyText': '（空字幕）',
  'export.preparing': '准备导出…',
  'export.progress': '导出 {percent}%',
  'export.saving': '正在保存…',
  'export.done': '导出完成',
  'export.failed': '导出失败',
  'export.idle': '导出 MP4',
  'current': 'frame {frame} · {time} s',
  'status.ready': '{width}×{height} · {fps} fps · frame {frame} / {total}',
  'resources': '{bytes} · hit {hits} · miss {misses} · evict {evictions}',
  'locale.switch': '切换语言',
};

const messages: Record<Locale, Record<MessageKey, string>> = { en, zh };
const storageKey = 'ticktoon.studio.locale';
const cookieKey = 'ticktoon_studio_locale';
const cookieMaxAge = 60 * 60 * 24 * 365;

function asLocale(value: string | null | undefined): Locale | null {
  return value === 'zh' || value === 'en' ? value : null;
}

/**
 * The workbench is served from a fresh loopback port on every start, so
 * localStorage (origin-scoped) would forget the language. Cookies are
 * host-scoped and ignore the port, which makes them survive restarts.
 */
function readLocaleCookie(): Locale | null {
  for (const entry of document.cookie.split(';')) {
    const [name, ...rest] = entry.trim().split('=');
    if (name === cookieKey) return asLocale(decodeURIComponent(rest.join('=')));
  }
  return null;
}

function initialLocale(): Locale {
  return readLocaleCookie() ?? asLocale(localStorage.getItem(storageKey)) ?? 'en';
}

function persistLocale(next: Locale): void {
  document.cookie = `${cookieKey}=${next}; path=/; max-age=${cookieMaxAge}; SameSite=Lax`;
  localStorage.setItem(storageKey, next);
}

let locale: Locale = initialLocale();

function t(key: MessageKey, vars?: Vars): string {
  const template = messages[locale][key];
  if (!vars) return template;
  return template.replace(/\{(\w+)\}/g, (match, name: string) =>
    name in vars ? String(vars[name]) : match,
  );
}

interface AnnotationPoint { x: number; y: number }
interface AnnotationStroke { points: AnnotationPoint[]; color: string; width: number }
interface AnnotationItem {
  id: string;
  time: number;
  frame: number;
  text: string;
  strokes: AnnotationStroke[];
  snapshot: string;
  status: 'open' | 'resolved' | 'dismissed';
  createdAt: string;
  resolvedAt?: string;
}
interface AnnotationStore { version: 1; items: AnnotationItem[] }

if (!inkContext) throw new Error('Could not create the annotation canvas');

interface WritableFile {
  write(data: Uint8Array | Blob | string): Promise<void>;
  close(): Promise<void>;
  abort?(): Promise<void>;
}

interface PickedFileHandle {
  name: string;
  createWritable(): Promise<WritableFile>;
  remove?(): Promise<void>;
}

interface SaveFilePicker {
  (options: {
    suggestedName?: string;
    types?: Array<{ description?: string; accept: Record<string, string[]> }>;
  }): Promise<PickedFileHandle>;
}

interface ReadyState {
  ok: boolean;
  error?: string;
  /** Studio opened with no project: show the picker prompt instead of a film. */
  needProject?: boolean;
  width?: number;
  height?: number;
  fps?: number;
  duration?: number;
}

interface HostWindow extends Window {
  __ticktoonReady?: ReadyState;
  __ticktoonCapture?: { canvas: HTMLCanvasElement; seek(time: number): Promise<void> };
  __ticktoonExport?: (options?: { onProgress?: (progress: number) => void }) => Promise<ReadableStream<Uint8Array>>;
  __ticktoonUpdate?: () => Promise<ReadyState>;
  __ticktoonLock?: () => Promise<number>;
  __ticktoonUnlock?: (token: number) => void;
}

const host = window as HostWindow;

interface FilmPayload {
  film?: unknown;
  error?: string;
  name?: string;
  dir?: string;
  /** No project chosen yet (empty Studio). */
  needProject?: boolean;
}

interface ProjectEntry {
  name: string;
  dir: string;
}

interface ProjectsPayload {
  root: string;
  current: string | null;
  projects: ProjectEntry[];
}

interface Instance {
  player: Player;
  runtime: RuntimeFilm;
  audioMixer: PreviewAudioMixer;
  sfx: PreviewAudioSink;
  video: VideoFrameCache;
  three: ThreeModule | undefined;
}

let player: Player | null = null;
let runtime: RuntimeFilm | null = null;
let audioMixer: PreviewAudioMixer | null = null;
let sfx: PreviewAudioSink | null = null;
let videoCache: VideoFrameCache | null = null;
let threeModule: ThreeModule | undefined;
let currentTime = 0;
let playing = false;
let raf = 0;
let playAnchor = 0;
let loadGeneration = 0;
let projectCount = 0;
let emptyStudio = false;
let pagehideBound = false;
let exporting = false;
type ExportPhase = 'idle' | 'preparing' | 'progress' | 'saving' | 'success' | 'error';
let exportPhase: ExportPhase = 'idle';
let exportProgress = 0;
let annotationStore: AnnotationStore = { version: 1, items: [] };
let annotating = false;
let annotationTime = 0;
let annotationFrame = 0;
let annotationStrokes: AnnotationStroke[] = [];
let activePointer: number | null = null;
let currentStroke: AnnotationStroke | null = null;

// Captures, sheets and in-place updates all use the same Player. The page is
// the only shared resource across short-lived CLI processes, so it owns the
// queue. A lease prevents a crashed command from locking the workbench forever.
const leaseMs = 15 * 60 * 1000;
let lockSequence = 0;
let lockTail: Promise<void> = Promise.resolve();
const lockReleases = new Map<number, () => void>();

async function acquireLock(): Promise<number> {
  const token = ++lockSequence;
  let release!: () => void;
  const gate = new Promise<void>((resolve) => { release = resolve; });
  const previous = lockTail;
  lockTail = previous.then(() => gate);
  await previous;
  lockReleases.set(token, release);
  setTimeout(() => {
    if (lockReleases.delete(token)) release();
  }, leaseMs);
  return token;
}

function releaseLock(token: number): void {
  const release = lockReleases.get(token);
  if (!release) return;
  lockReleases.delete(token);
  release();
}

function clampTime(time: number): number {
  const duration = runtime?.duration ?? 0;
  return Math.min(duration, Math.max(0, Number.isFinite(time) ? time : 0));
}

function formatTime(time: number): string {
  const safe = Math.max(0, time);
  const minutes = Math.floor(safe / 60);
  const seconds = (safe % 60).toFixed(1).padStart(4, '0');
  return `${String(minutes).padStart(2, '0')}:${seconds}`;
}

let statusState: { key: MessageKey; vars: Vars | undefined } = {
  key: 'status.loadingFilm',
  vars: undefined,
};

function setStatus(key: MessageKey, vars?: Vars): void {
  statusState = { key, vars };
  statusLabel.textContent = t(key, vars);
  // The label truncates to protect the top bar; the tooltip keeps the full
  // text (saved paths, cover paths) readable.
  statusLabel.title = statusLabel.textContent;
}

function applyStaticStrings(): void {
  document.documentElement.lang = locale === 'zh' ? 'zh-CN' : 'en';
  for (const element of document.querySelectorAll<HTMLElement>('[data-i18n]')) {
    const key = element.dataset.i18n as MessageKey | undefined;
    if (key) element.textContent = t(key);
  }
  for (const element of document.querySelectorAll<HTMLElement>('[data-i18n-placeholder]')) {
    const key = element.dataset.i18nPlaceholder as MessageKey | undefined;
    if (key) (element as HTMLInputElement).placeholder = t(key);
  }
  for (const element of document.querySelectorAll<HTMLElement>('[data-i18n-aria-label]')) {
    const key = element.dataset.i18nAriaLabel as MessageKey | undefined;
    if (key) element.setAttribute('aria-label', t(key));
  }
  for (const element of document.querySelectorAll<HTMLElement>('[data-i18n-title]')) {
    const key = element.dataset.i18nTitle as MessageKey | undefined;
    if (key) element.title = t(key);
  }
}

function renderLocaleButton(): void {
  localeButton.textContent = locale === 'zh' ? 'EN' : '中文';
  localeButton.title = t('locale.switch');
  localeButton.setAttribute('aria-label', t('locale.switch'));
}

function setLocale(next: Locale): void {
  locale = next;
  persistLocale(next);
  applyStaticStrings();
  renderLocaleButton();
  renderAnnotationGuide();
  statusLabel.textContent = t(statusState.key, statusState.vars);
  if (runtime) {
    renderAudioList(runtime);
    renderCueList(runtime);
  }
  renderAnnotations();
  updateUi();
  renderExportLabel();
  // The picker option (and the empty-state placeholder) is built in JS.
  void loadProjects();
}

function setPlaying(value: boolean): void {
  playing = value;
  playButton.textContent = value ? '⏸' : '▶';
}

function setControlsEnabled(enabled: boolean): void {
  playButton.disabled = !enabled || annotating;
  previousButton.disabled = !enabled || annotating;
  nextButton.disabled = !enabled || annotating;
  seekInput.disabled = !enabled || annotating;
  annotateButton.disabled = !enabled || exporting || annotating;
  saveFrameButton.disabled = !enabled || exporting || annotating;
  setCoverButton.disabled = !enabled || exporting || annotating;
  exportButton.disabled = !enabled || exporting || annotating;
  annotationSaveButton.disabled = !annotating || annotationStrokes.length === 0;
  annotationCancelButton.disabled = !annotating;
  annotationText.disabled = !annotating;
  controls.classList.toggle('disabled', !enabled);
}

function selectTab(name: string): void {
  for (const button of tabButtons) {
    button.classList.toggle('active', button.dataset.tab === name && !button.hidden);
  }
  for (const panel of tabPanels) {
    panel.classList.toggle('active', panel.dataset.panel === name);
  }
}

function clearDiagnostics(): void {
  errorLabel.textContent = '';
  errorLabel.title = '';
  diagnosticsLabel.textContent = '';
  diagnosticsTab.hidden = true;
  diagnosticsTabCount.textContent = '';
  if (diagnosticsTab.classList.contains('active')) selectTab('overview');
}

function reportFailure(error: unknown, statusKey: MessageKey): ReadyState {
  const message = error instanceof Error ? error.message : String(error);
  setStatus(statusKey);
  errorLabel.textContent = t('error.seeDiagnostics');
  errorLabel.title = message;
  diagnosticsLabel.textContent = message;
  diagnosticsTab.hidden = false;
  diagnosticsTabCount.textContent = '!';
  selectTab('diagnostics');
  const ready: ReadyState = { ok: false, error: message };
  host.__ticktoonReady = ready;
  return ready;
}

/** Same-origin asset URLs are shown as project paths; remote URLs stay absolute. */
function displaySrc(src: string): string {
  try {
    const url = new URL(src, location.href);
    if (url.origin !== location.origin) return src;
    const pathname = decodeURIComponent(url.pathname);
    return pathname.startsWith('/') ? pathname.slice(1) : pathname;
  } catch {
    return src;
  }
}

function formatBytes(value: number): string {
  if (value >= 1024 * 1024 * 1024) return `${(value / 1024 / 1024 / 1024).toFixed(2)} GB`;
  if (value >= 1024 * 1024) return `${(value / 1024 / 1024).toFixed(1)} MB`;
  if (value >= 1024) return `${Math.round(value / 1024)} KB`;
  return `${value} B`;
}

function eventRow(when: string, main: string, meta: string, onSeek: () => void): HTMLDivElement {
  const row = document.createElement('div');
  row.className = 'event-row';
  const time = document.createElement('div');
  time.className = 'when';
  time.textContent = when;
  const title = document.createElement('div');
  title.className = 'main';
  title.textContent = main;
  const detail = document.createElement('div');
  detail.className = 'meta';
  detail.textContent = meta;
  row.append(time, title, detail);
  row.addEventListener('click', onSeek);
  return row;
}

function renderAudioList(film: RuntimeFilm): void {
  audioTabCount.textContent = film.audio.length ? String(film.audio.length) : '';
  if (!film.audio.length) {
    const empty = document.createElement('div');
    empty.className = 'empty';
    empty.textContent = t('audio.empty');
    audioList.replaceChildren(empty);
    return;
  }
  audioList.replaceChildren(...film.audio.map((event) => {
    const details = [`${event.at.toFixed(2)}s – ${(event.at + event.duration).toFixed(2)}s`];
    if (event.volume !== undefined) details.push(t('audio.volume', { value: event.volume }));
    if (event.fadeIn) details.push(t('audio.fadeIn', { value: event.fadeIn }));
    if (event.fadeOut) details.push(t('audio.fadeOut', { value: event.fadeOut }));
    return eventRow(
      details.join(' · '),
      event.role ?? 'audio',
      displaySrc(event.src),
      () => {
        if (annotating) return;
        pause();
        void seekTo(event.at).catch((error: unknown) => reportFailure(error, 'status.runtimeError'));
      },
    );
  }));
}

function renderCueList(film: RuntimeFilm): void {
  cueTabCount.textContent = film.cues.length ? String(film.cues.length) : '';
  if (!film.cues.length) {
    const empty = document.createElement('div');
    empty.className = 'empty';
    empty.textContent = t('cue.empty');
    cueList.replaceChildren(empty);
    return;
  }
  cueList.replaceChildren(...film.cues.map((cue) => {
    const meta = cue.chars.length ? t('cue.chars', { count: cue.chars.length }) : t('cue.whole');
    return eventRow(
      `${cue.start.toFixed(2)}s – ${cue.end.toFixed(2)}s · ${meta}`,
      cue.text || t('cue.emptyText'),
      '',
      () => {
        if (annotating) return;
        pause();
        void seekTo(cue.start).catch((error: unknown) => reportFailure(error, 'status.runtimeError'));
      },
    );
  }));
}

function updateOverview(): void {
  if (!runtime) return;
  const open = annotationStore.items.filter((item) => item.status === 'open').length;
  const frame = player?.frameAt(currentTime) ?? 0;
  const resources = player?.resourceStats();
  // Zero-width spaces after each separator give the browser break points at
  // folder boundaries; without them a long path wraps mid-name.
  infoProject.textContent = projectDir ? projectDir.replace(/([\\/])/g, '$1\u200b') : '—';
  infoProject.disabled = !projectDir;
  infoSize.textContent = `${runtime.width}×${runtime.height}`;
  infoFps.textContent = `${runtime.fps} fps`;
  infoDuration.textContent = `${runtime.duration.toFixed(2)} s`;
  infoFrames.textContent = String(runtime.totalFrames);
  infoCurrent.textContent = t('current', { frame, time: currentTime.toFixed(2) });
  infoAudio.textContent = String(runtime.audio.length);
  infoCues.textContent = String(runtime.cues.length);
  infoAnnotations.textContent = t('annotation.total', { open, total: annotationStore.items.length });
  infoResources.textContent = resources
    ? t('resources', {
      bytes: formatBytes(resources.bytes),
      hits: resources.hits,
      misses: resources.misses,
      evictions: resources.evictions,
    })
    : '—';
}

function drawStrokes(context: CanvasRenderingContext2D, width: number, height: number, clear = true): void {
  if (clear) context.clearRect(0, 0, width, height);
  for (const stroke of annotationStrokes) {
    const first = stroke.points[0];
    if (!first) continue;
    context.strokeStyle = stroke.color;
    context.fillStyle = stroke.color;
    context.lineWidth = Math.max(1, stroke.width * width);
    context.lineCap = 'round';
    context.lineJoin = 'round';
    if (stroke.points.length === 1) {
      context.beginPath();
      context.arc(first.x * width, first.y * height, context.lineWidth / 2, 0, Math.PI * 2);
      context.fill();
      continue;
    }
    context.beginPath();
    context.moveTo(first.x * width, first.y * height);
    for (let index = 1; index < stroke.points.length; index += 1) {
      const point = stroke.points[index]!;
      context.lineTo(point.x * width, point.y * height);
    }
    context.stroke();
  }
}

function redrawInk(): void {
  if (!inkContext) return;
  drawStrokes(inkContext, ink.width, ink.height);
}

function positionInk(): void {
  const canvas = player?.canvas;
  if (!canvas) return;
  const canvasRect = canvas.getBoundingClientRect();
  const mountRect = mount.getBoundingClientRect();
  ink.style.left = `${canvasRect.left - mountRect.left}px`;
  ink.style.top = `${canvasRect.top - mountRect.top}px`;
  ink.style.width = `${canvasRect.width}px`;
  ink.style.height = `${canvasRect.height}px`;
}

function layoutCanvas(): void {
  const canvas = player?.canvas;
  if (!canvas || !runtime) return;
  const mountStyle = getComputedStyle(mount);
  const paddingWidth = (parseFloat(mountStyle.paddingLeft) || 0) + (parseFloat(mountStyle.paddingRight) || 0);
  const paddingHeight = (parseFloat(mountStyle.paddingTop) || 0) + (parseFloat(mountStyle.paddingBottom) || 0);
  const availableWidth = Math.max(1, mount.clientWidth - paddingWidth);
  const availableHeight = Math.max(1, mount.clientHeight - paddingHeight);
  const scale = Math.min(availableWidth / runtime.width, availableHeight / runtime.height);
  canvas.style.width = `${Math.max(1, Math.floor(runtime.width * scale))}px`;
  canvas.style.height = `${Math.max(1, Math.floor(runtime.height * scale))}px`;
  positionInk();
}

function annotationPoint(event: PointerEvent, clamp = false): AnnotationPoint | null {
  const rect = ink.getBoundingClientRect();
  if (!rect.width || !rect.height) return null;
  const outside = event.clientX < rect.left || event.clientX > rect.right
    || event.clientY < rect.top || event.clientY > rect.bottom;
  if (outside && !clamp) return null;
  const clientX = Math.max(rect.left, Math.min(rect.right, event.clientX));
  const clientY = Math.max(rect.top, Math.min(rect.bottom, event.clientY));
  return {
    x: (clientX - rect.left) / rect.width,
    y: (clientY - rect.top) / rect.height,
  };
}

function startAnnotation(): void {
  if (!player || !runtime || annotating || exporting) return;
  pause();
  annotating = true;
  annotationTime = currentTime;
  annotationFrame = player.frameAt(currentTime);
  annotationStrokes = [];
  currentStroke = null;
  activePointer = null;
  annotationText.value = '';
  annotationCompose.hidden = false;
  ink.width = runtime.width;
  ink.height = runtime.height;
  ink.classList.add('visible');
  layoutCanvas();
  setControlsEnabled(true);
  redrawInk();
  annotationText.focus();
  selectTab('annotations');
}

function cancelAnnotation(): void {
  if (!annotating) return;
  annotating = false;
  annotationStrokes = [];
  currentStroke = null;
  activePointer = null;
  annotationCompose.hidden = true;
  annotationText.value = '';
  ink.classList.remove('visible');
  redrawInk();
  setControlsEnabled(player !== null);
}

function undoAnnotationStroke(): void {
  if (!annotating || activePointer !== null) return;
  annotationStrokes.pop();
  redrawInk();
  setControlsEnabled(true);
}

function blobToDataUrl(blob: Blob): Promise<string> {
  return new Promise((resolve, reject) => {
    const reader = new FileReader();
    reader.onload = () => resolve(String(reader.result));
    reader.onerror = () => reject(reader.error ?? new Error('Could not read the annotation snapshot'));
    reader.readAsDataURL(blob);
  });
}

async function annotationRequest(payload: Record<string, unknown>): Promise<AnnotationStore> {
  const response = await fetch('/annotations', {
    method: 'POST',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify(payload),
  });
  const body = await response.json().catch(() => ({})) as { ok?: boolean; error?: string; store?: AnnotationStore };
  if (!response.ok || !body.ok || !body.store) throw new Error(body.error ?? `Annotation request failed: HTTP ${response.status}`);
  return body.store;
}

async function saveAnnotation(): Promise<void> {
  if (!annotating || !player || !annotationStrokes.length) return;
  annotationSaveButton.disabled = true;
  annotationCancelButton.disabled = true;
  try {
    const composite = document.createElement('canvas');
    composite.width = player.canvas.width;
    composite.height = player.canvas.height;
    const context = composite.getContext('2d');
    if (!context) throw new Error('Could not create the annotation snapshot canvas');
    context.drawImage(player.canvas, 0, 0, composite.width, composite.height);
    drawStrokes(context, composite.width, composite.height, false);
    const blob = await new Promise<Blob>((resolve, reject) => {
      composite.toBlob((value) => (value ? resolve(value) : reject(new Error('Could not encode the annotation snapshot'))), 'image/png');
    });
    annotationStore = await annotationRequest({
      action: 'create',
      time: annotationTime,
      frame: annotationFrame,
      text: annotationText.value,
      strokes: annotationStrokes,
      image: await blobToDataUrl(blob),
    });
    cancelAnnotation();
    renderAnnotations();
  } catch (error) {
    showActionError(error);
    setControlsEnabled(true);
  }
}

async function setAnnotationStatus(id: string, status: AnnotationItem['status']): Promise<void> {
  try {
    annotationStore = await annotationRequest({ action: 'update', id, status });
    renderAnnotations();
  } catch (error) {
    showActionError(error);
  }
}

async function deleteAnnotationItem(id: string): Promise<void> {
  try {
    annotationStore = await annotationRequest({ action: 'delete', id });
    renderAnnotations();
  } catch (error) {
    showActionError(error);
  }
}

function renderAnnotations(): void {
  const open = annotationStore.items.filter((item) => item.status === 'open');
  annotationCount.textContent = t('annotation.open', { count: open.length });
  annotationTabCount.textContent = open.length ? String(open.length) : '';
  const visible = showResolvedInput.checked ? annotationStore.items : open;

  const cards = visible.map((item) => {
    const card = document.createElement('div');
    card.className = 'annotation-card';
    const image = document.createElement('img');
    image.src = `/${item.snapshot}`;
    image.alt = t('annotation.imageAlt', { time: item.time.toFixed(2) });
    image.title = t('annotation.imageTitle');
    image.addEventListener('click', () => {
      if (annotating) return;
      pause();
      void seekTo(item.time).catch((error: unknown) => reportFailure(error, 'status.runtimeError'));
    });
    const body = document.createElement('div');
    body.className = 'body';
    const head = document.createElement('div');
    head.className = 'head';
    const time = document.createElement('span');
    time.className = 'time';
    time.textContent = `t=${item.time.toFixed(2)}s`;
    const status = document.createElement('span');
    status.className = 'status';
    status.textContent = item.status === 'open'
      ? t('annotation.statusOpen')
      : item.status === 'resolved' ? t('annotation.statusResolved') : t('annotation.statusDismissed');
    head.append(time, status);
    const desc = document.createElement('div');
    desc.className = 'desc';
    desc.textContent = item.text || t('annotation.noDescription');
    const actions = document.createElement('div');
    actions.className = 'actions';
    if (item.status === 'open') {
      const resolve = document.createElement('button');
      resolve.textContent = t('annotation.resolve');
      resolve.addEventListener('click', () => void setAnnotationStatus(item.id, 'resolved'));
      const dismiss = document.createElement('button');
      dismiss.textContent = t('annotation.dismiss');
      dismiss.addEventListener('click', () => void setAnnotationStatus(item.id, 'dismissed'));
      actions.append(resolve, dismiss);
    } else {
      const reopen = document.createElement('button');
      reopen.textContent = t('annotation.reopen');
      reopen.addEventListener('click', () => void setAnnotationStatus(item.id, 'open'));
      actions.append(reopen);
    }
    const remove = document.createElement('button');
    remove.textContent = t('annotation.delete');
    remove.addEventListener('click', () => void deleteAnnotationItem(item.id));
    actions.append(remove);
    body.append(head, desc, actions);
    card.append(image, body);
    return card;
  });
  if (!cards.length) {
    const empty = document.createElement('div');
    empty.className = 'empty';
    empty.textContent = t('annotation.empty');
    annotationList.replaceChildren(empty);
  } else {
    annotationList.replaceChildren(...cards);
  }
  updateOverview();
}

async function loadAnnotations(): Promise<void> {
  try {
    const response = await fetch('/annotations', { cache: 'no-store' });
    if (!response.ok) return;
    annotationStore = await response.json() as AnnotationStore;
    renderAnnotations();
  } catch {
    // The workbench can still render a film if the annotation endpoint is unavailable.
  }
}

function copyFallback(text: string): boolean {
  const area = document.createElement('textarea');
  try {
    area.value = text;
    area.style.position = 'fixed';
    area.style.opacity = '0';
    document.body.appendChild(area);
    area.select();
    return document.execCommand('copy');
  } catch {
    return false;
  } finally {
    area.remove();
  }
}

/**
 * Copies the project folder path. The page only ever learns the absolute path
 * from the host, so this is the one place an author can grab it without
 * digging through the shell's `pwd`.
 */
async function copyProjectPath(): Promise<void> {
  if (!projectDir) return;
  let copied = false;
  try {
    if (navigator.clipboard) {
      await navigator.clipboard.writeText(projectDir);
      copied = true;
    }
  } catch {
    copied = false;
  }
  if (!copied) copied = copyFallback(projectDir);
  if (!copied) {
    showActionError(new Error(t('info.projectCopyFailed')));
    return;
  }
  infoProject.dataset.state = 'copied';
  setStatus('status.projectCopied');
  setTimeout(() => {
    delete infoProject.dataset.state;
  }, 1600);
}

function renderAnnotationGuide(): void {
  const expanded = annotationGuide.classList.contains('expanded');
  annotationExpandButton.textContent = expanded ? t('annotation.collapse') : t('annotation.expand');
  annotationExpandButton.setAttribute('aria-expanded', String(expanded));
}

function markAnnotationCopied(): void {
  annotationCopyButton.textContent = t('annotation.copied');
  setTimeout(() => {
    annotationCopyButton.textContent = t('annotation.copy');
  }, 1600);
}

function failAnnotationCopy(): void {
  annotationGuide.classList.add('expanded');
  renderAnnotationGuide();
  const command = document.getElementById('annotation-command');
  if (command) {
    const range = document.createRange();
    range.selectNodeContents(command);
    const selection = window.getSelection();
    selection?.removeAllRanges();
    selection?.addRange(range);
  }
  showActionError(new Error(t('annotation.copyFailed')));
}

function copyAnnotationInstruction(): void {
  const text = t('annotation.agentCommand');
  let settled = false;
  const finish = (copied: boolean): void => {
    if (settled) return;
    settled = true;
    clearTimeout(timer);
    if (copied) markAnnotationCopied();
    else failAnnotationCopy();
  };
  const timer = setTimeout(() => finish(false), 1200);
  if (copyFallback(text)) {
    finish(true);
    return;
  }
  if (!navigator.clipboard) {
    finish(false);
    return;
  }
  void navigator.clipboard.writeText(text).then(
    () => finish(true),
    () => finish(false),
  );
}

function updateUi(): void {
  if (!runtime) return;
  // A repaint means the visible frame may have changed, so a pending
  // "replace the cover?" confirmation no longer refers to what is on screen.
  if (pendingCoverFile) {
    pendingCoverFile = null;
    renderCoverLabel();
  }
  seekInput.max = String(runtime.duration);
  seekInput.value = String(currentTime);
  timeLabel.textContent = `${formatTime(currentTime)} / ${formatTime(runtime.duration)}`;
  const frame = player?.frameAt(currentTime) ?? 0;
  infoCurrent.textContent = t('current', { frame, time: currentTime.toFixed(2) });
  setStatus('status.ready', {
    width: runtime.width,
    height: runtime.height,
    fps: runtime.fps,
    frame,
    total: runtime.totalFrames,
  });
}

async function paint(): Promise<void> {
  if (!player) return;
  await player.renderAt(currentTime);
  updateUi();
}

function pause(): void {
  cancelAnimationFrame(raf);
  raf = 0;
  setPlaying(false);
  sfx?.setEnabled(false);
  audioMixer?.sync(currentTime, false);
}

function play(): void {
  if (!player || !runtime || playing) return;
  const activeRuntime = runtime;
  if (currentTime >= activeRuntime.duration) currentTime = 0;
  setPlaying(true);
  sfx?.resume();
  sfx?.setEnabled(true);
  audioMixer?.sync(currentTime, true, true);
  playAnchor = performance.now() - currentTime * 1000;
  const frame = (now: number) => {
    if (!playing) return;
    currentTime = Math.min(activeRuntime.duration, (now - playAnchor) / 1000);
    void paint()
      .then(() => {
        if (!playing) return;
        audioMixer?.sync(currentTime, true);
        if (currentTime >= activeRuntime.duration) pause();
        else raf = requestAnimationFrame(frame);
      })
      .catch((error: unknown) => {
        pause();
        reportFailure(error, 'status.runtimeError');
      });
  };
  raf = requestAnimationFrame(frame);
}

function togglePlay(): void {
  if (playing) pause();
  else play();
}

function step(direction: -1 | 1): void {
  if (!player || !runtime) return;
  pause();
  const frame = player.frameAt(currentTime) + direction;
  currentTime = Math.min(runtime.duration, Math.max(0, frame / runtime.fps));
  void paint()
    .then(() => audioMixer?.sync(currentTime, false, true))
    .catch((error: unknown) => reportFailure(error, 'status.runtimeError'));
}

function showAudioError(error: unknown): void {
  const message = error instanceof Error ? error.message : String(error);
  errorLabel.textContent = t('error.audioPlayback', { message });
  errorLabel.title = message;
}

async function seekTo(time: number): Promise<void> {
  pause();
  currentTime = clampTime(time);
  await paint();
  audioMixer?.sync(currentTime, false, true);
}

function showActionError(error: unknown): void {
  const raw = error instanceof Error ? error.message : String(error);
  const offline = /failed to fetch|fetch failed|load failed|networkerror|network request failed|err_connection_refused/i.test(raw);
  const message = offline ? t('error.serverGone') : raw;
  errorLabel.textContent = message;
  errorLabel.title = message;
}

/** Local time stamp for export names, e.g. `20261218-125847`. */
function exportStamp(): string {
  const now = new Date();
  const pad = (value: number): string => String(value).padStart(2, '0');
  return `${now.getFullYear()}${pad(now.getMonth() + 1)}${pad(now.getDate())}-${pad(now.getHours())}${pad(now.getMinutes())}${pad(now.getSeconds())}`;
}

/**
 * Suggested export name: `<project>-<timestamp>.mp4`. The project name keeps
 * exports from different projects apart in one download folder, and the stamp
 * keeps repeated exports from silently overwriting each other. Falls back to
 * `film-<timestamp>.mp4` before a project is served (empty Studio).
 */
function exportFileName(): string {
  const base = projectName.replace(/[\\/:*?"<>|]/g, '-').trim();
  return `${base || 'film'}-${exportStamp()}.mp4`;
}

function downloadBlob(blob: Blob, name: string): void {
  const url = URL.createObjectURL(blob);
  const link = document.createElement('a');
  link.href = url;
  link.download = name;
  link.click();
  setTimeout(() => URL.revokeObjectURL(url), 2000);
}

function savePicker(): SaveFilePicker | undefined {
  return (window as unknown as { showSaveFilePicker?: SaveFilePicker }).showSaveFilePicker;
}

function fileTypes(type: string, extension: string): Array<{ description: string; accept: Record<string, string[]> }> {
  const description = type === 'image/png' ? 'PNG image' : type === 'image/jpeg' ? 'JPEG image' : 'MP4 video';
  return [{ description, accept: { [type]: [extension] } }];
}

/**
 * A picked file handle whose writable stopped responding. Embedded Chromium
 * shells (e.g. Electron-based preview panels) can resolve `showSaveFilePicker`
 * yet never settle `createWritable`/`write`/`close`; without a deadline the
 * export button would sit on "Exporting 100%" forever.
 */
class SaveStalledError extends Error {
  constructor(step: string, ms: number) {
    super(`Saving to the chosen file stalled at ${step} after ${Math.round(ms / 1000)}s`);
    this.name = 'SaveStalledError';
  }
}

const SAVE_OPEN_TIMEOUT_MS = 20_000;
const SAVE_WRITE_TIMEOUT_MS = 30_000;

function withSaveTimeout<T>(promise: Promise<T>, ms: number, step: string): Promise<T> {
  return new Promise<T>((resolve, reject) => {
    const timer = setTimeout(() => reject(new SaveStalledError(step, ms)), ms);
    promise.then(
      (value) => {
        clearTimeout(timer);
        resolve(value);
      },
      (error: unknown) => {
        clearTimeout(timer);
        reject(error);
      },
    );
  });
}

/** Asks a stalled writable to abort, without waiting on it forever. */
async function abandonWritable(writable: WritableFile): Promise<void> {
  const aborted = writable.abort?.();
  if (!aborted) return;
  await Promise.race([aborted.catch(() => {}), new Promise<void>((resolve) => setTimeout(resolve, 1000))]);
}

/** Deletes the placeholder a stalled picker left behind, best-effort and bounded. */
async function discardPlaceholder(handle: PickedFileHandle): Promise<void> {
  const removed = handle.remove?.();
  if (!removed) return;
  await Promise.race([removed.catch(() => {}), new Promise<void>((resolve) => setTimeout(resolve, 2000))]);
}

/** Writes `blob` into a picked file handle, failing fast when the host stalls. */
async function saveBlobToHandle(blob: Blob, handle: PickedFileHandle): Promise<void> {
  const writable = await withSaveTimeout(handle.createWritable(), SAVE_OPEN_TIMEOUT_MS, 'createWritable');
  try {
    // Write and close explicitly. Piping into FileSystemWritableFileStream can
    // fail with an InvalidStateError when the target handle changes on disk.
    await withSaveTimeout(writable.write(blob), SAVE_WRITE_TIMEOUT_MS, 'write');
    await withSaveTimeout(writable.close(), SAVE_WRITE_TIMEOUT_MS, 'close');
  } catch (error) {
    await abandonWritable(writable);
    throw error;
  }
}

/** Writes `blob` and resolves to the name the bytes landed under. */
async function saveBlob(blob: Blob, name: string, type: string, extension: string): Promise<string> {
  const picker = savePicker();
  if (!picker) {
    downloadBlob(blob, name);
    return name;
  }
  const handle = await picker({ suggestedName: name, types: fileTypes(type, extension) });
  try {
    await saveBlobToHandle(blob, handle);
    return handle.name;
  } catch {
    // Any failure from the picked handle (a stalled timeout, or an immediate
    // DOMException from createWritable/write/close in embedded shells) must
    // fall back to a download instead of surfacing as a save error.
    await discardPlaceholder(handle);
    downloadBlob(blob, name);
    return name;
  }
}

/**
 * Hands a finished MP4 to the Studio process, which writes it into the
 * project's `.ticktoon/exports/`. Used when the browser's save handle stalls:
 * a same-origin POST keeps working where the File System Access API does not.
 */
async function uploadExport(blob: Blob, name: string): Promise<string | null> {
  const response = await fetch(`/export?name=${encodeURIComponent(name)}`, {
    method: 'POST',
    headers: { 'content-type': 'video/mp4' },
    body: blob,
  });
  if (!response.ok) return null;
  const body = (await response.json().catch(() => null)) as { ok?: boolean; path?: string } | null;
  return body?.ok === true && typeof body.path === 'string' ? body.path : null;
}

type StreamSaveResult =
  | { kind: 'saved' }
  | { kind: 'fallback'; chunks: Uint8Array[]; step: string };

/**
 * Streams the encoder's output into the picked file handle. When the host's
 * writable stalls (some embedded Chromium shells resolve the picker yet never
 * settle `createWritable`/`write`/`close`), the bytes already read plus the
 * rest of the stream are returned so the caller can fall back to another save
 * channel instead of hanging on "Exporting 100%".
 */
async function saveStream(stream: ReadableStream<Uint8Array>, handle: PickedFileHandle): Promise<StreamSaveResult> {
  const chunks: Uint8Array[] = [];
  const reader = stream.getReader();
  let writable: WritableFile | null = null;
  try {
    writable = await withSaveTimeout(handle.createWritable(), SAVE_OPEN_TIMEOUT_MS, 'createWritable');
    for (;;) {
      const next = await reader.read();
      if (next.done) break;
      if (next.value) {
        chunks.push(next.value);
        await withSaveTimeout(writable.write(next.value), SAVE_WRITE_TIMEOUT_MS, 'write');
      }
    }
    await withSaveTimeout(writable.close(), SAVE_WRITE_TIMEOUT_MS, 'close');
    return { kind: 'saved' };
  } catch (error) {
    // The picked handle can fail in two ways: it stalls (some embedded shells
    // resolve the picker but never settle the writable), or it throws a real
    // DOMException such as "Failed to execute 'createWritable'". Both must fall
    // back to the Studio-side save; only the user's own cancellation is fatal.
    if (error instanceof DOMException && error.name === 'AbortError') {
      await reader.cancel().catch(() => {});
      if (writable) await abandonWritable(writable);
      throw error;
    }
    // Drain what is left of the stream without touching the broken writable.
    try {
      for (;;) {
        const next = await reader.read();
        if (next.done) break;
        if (next.value) chunks.push(next.value);
      }
    } catch {
      // Fall back with the chunks already in hand.
    }
    if (writable) await abandonWritable(writable);
    const step = error instanceof Error ? error.message : String(error);
    return { kind: 'fallback', chunks, step };
  }
}

/** Saves a finished export without a picked handle: the Studio writes it, else a download. */
async function deliverExport(blob: Blob, fileName: string): Promise<void> {
  let path: string | null = null;
  try {
    path = await uploadExport(blob, fileName);
  } catch {
    path = null;
  }
  if (path) {
    setStatus('status.savedTo', { path });
    return;
  }
  downloadBlob(blob, fileName);
}

/**
 * JPEG quality for both "Save frame" and "Set as cover", matching
 * `SHOT_QUALITY` in `src/host/session.ts`: a 1080p frame lands around 200 KB
 * with no visible loss, and the Studio and `npx ticktoon shot` must produce
 * the same-looking file for the same frame.
 */
const FRAME_QUALITY = 0.92;

/** Encodes the currently displayed frame. */
function encodeFrame(): Promise<Blob> {
  return new Promise<Blob>((resolve, reject) => {
    const canvas = player?.canvas;
    if (!canvas) {
      reject(new Error('No frame to encode yet'));
      return;
    }
    canvas.toBlob(
      (value) => (value ? resolve(value) : reject(new Error('Could not encode the current frame'))),
      'image/jpeg',
      FRAME_QUALITY,
    );
  });
}

async function saveFrame(): Promise<void> {
  if (!player || annotating) return;
  const token = await acquireLock();
  try {
    pause();
    const blob = await encodeFrame();
    const frame = player.frameAt(currentTime);
    const saved = await saveBlob(blob, `frame-${frame}.jpg`, 'image/jpeg', '.jpg');
    setStatus('status.savedTo', { path: saved });
  } catch (error) {
    if (!(error instanceof DOMException && error.name === 'AbortError')) showActionError(error);
  } finally {
    releaseLock(token);
  }
}

/**
 * Name of a cover already in the project, after the page reported one. Any
 * repaint or project switch clears it: the confirmation belongs to one frame.
 */
let pendingCoverFile: string | null = null;

function renderCoverLabel(): void {
  setCoverButton.textContent = pendingCoverFile
    ? t('action.setCoverReplace', { file: pendingCoverFile })
    : t('action.setCover');
}

/** POSTs raw JPEG bytes; the server writes `<project>/poster.jpg`. */
async function postCover(blob: Blob, overwrite: boolean): Promise<{
  status: number;
  ok: boolean;
  file?: string;
  path?: string;
  error?: string;
}> {
  const response = await fetch(`/poster${overwrite ? '?overwrite=1' : ''}`, {
    method: 'POST',
    headers: { 'content-type': 'image/jpeg' },
    body: blob,
  });
  const body = await response.json().catch(() => ({})) as { ok?: boolean; file?: string; path?: string; error?: string };
  return {
    status: response.status,
    ok: response.ok && body.ok === true,
    ...(body.file !== undefined ? { file: body.file } : {}),
    ...(body.path !== undefined ? { path: body.path } : {}),
    ...(body.error !== undefined ? { error: body.error } : {}),
  };
}

async function setCover(): Promise<void> {
  if (!player || !projectDir || annotating || exporting) return;
  const token = await acquireLock();
  const overwrite = pendingCoverFile !== null;
  pendingCoverFile = null;
  try {
    pause();
    const blob = await encodeFrame();
    const result = await postCover(blob, overwrite);
    // 409 is the server refusing to overwrite a hand-picked cover: turn the
    // button into a confirmation instead of spending a modal dialog on it.
    if (result.status === 409) {
      pendingCoverFile = result.file ?? 'poster.jpg';
      renderCoverLabel();
      setStatus('status.coverConfirm', { file: pendingCoverFile });
      return;
    }
    if (!result.ok) throw new Error(result.error ?? `HTTP ${result.status}`);
    renderCoverLabel();
    setStatus('status.coverSaved', { path: result.path ?? '' });
    setCoverButton.dataset.state = 'success';
    setTimeout(() => {
      delete setCoverButton.dataset.state;
    }, 2000);
  } catch (error) {
    if (!(error instanceof DOMException && error.name === 'AbortError')) showActionError(error);
  } finally {
    releaseLock(token);
    setControlsEnabled(player !== null);
  }
}

function renderExportLabel(): void {
  delete exportButton.dataset.state;
  switch (exportPhase) {
    case 'preparing':
      exportButton.textContent = t('export.preparing');
      break;
    case 'progress':
      exportButton.textContent = t('export.progress', { percent: Math.round(exportProgress * 100) });
      break;
    case 'saving':
      exportButton.textContent = t('export.saving');
      break;
    case 'success':
      exportButton.textContent = t('export.done');
      exportButton.dataset.state = 'success';
      break;
    case 'error':
      exportButton.textContent = t('export.failed');
      exportButton.dataset.state = 'error';
      break;
    default:
      exportButton.textContent = t('export.idle');
  }
}

async function exportCurrent(): Promise<void> {
  if (exporting || annotating || !host.__ticktoonExport) return;
  exporting = true;
  setControlsEnabled(player !== null);

  // Ask for the destination before rendering. `showSaveFilePicker` needs the
  // click's user activation, and the user may cancel: rendering first would
  // spend a whole encode on a file that never gets written.
  const fileName = exportFileName();
  const picker = savePicker();
  let handle: PickedFileHandle | null = null;
  if (picker) {
    try {
      handle = await picker({ suggestedName: fileName, types: fileTypes('video/mp4', '.mp4') });
    } catch (error) {
      exporting = false;
      setControlsEnabled(player !== null);
      if (!(error instanceof DOMException && error.name === 'AbortError')) showActionError(error);
      return;
    }
  }

  exportPhase = 'preparing';
  exportProgress = 0;
  renderExportLabel();
  const token = await acquireLock();
  let stream: ReadableStream<Uint8Array>;
  try {
    stream = await host.__ticktoonExport({
      onProgress: (progress: number) => {
        exportPhase = 'progress';
        exportProgress = progress;
        renderExportLabel();
      },
    });
  } catch (error) {
    releaseLock(token);
    exporting = false;
    setControlsEnabled(player !== null);
    exportPhase = 'error';
    renderExportLabel();
    showActionError(error);
    return;
  }
  releaseLock(token);

  try {
    // The name was fixed before the picker opened, so the handle and the
    // fallback agree.
    exportPhase = 'saving';
    renderExportLabel();
    if (handle) {
      const saved = await saveStream(stream, handle);
      if (saved.kind === 'saved') {
        setStatus('status.savedTo', { path: handle.name });
      } else {
        // The host's file handle stalled or threw. Drop the placeholder it
        // may have created and deliver the finished bytes another way.
        await discardPlaceholder(handle);
        await deliverExport(new Blob(saved.chunks as BlobPart[], { type: 'video/mp4' }), fileName);
      }
    } else {
      const chunks: Uint8Array[] = [];
      const reader = stream.getReader();
      for (;;) {
        const next = await reader.read();
        if (next.done) break;
        if (next.value) chunks.push(next.value);
      }
      await deliverExport(new Blob(chunks as BlobPart[], { type: 'video/mp4' }), fileName);
    }
    exportPhase = 'success';
    renderExportLabel();
    setTimeout(() => {
      if (!exporting && exportPhase === 'success') {
        exportPhase = 'idle';
        renderExportLabel();
      }
    }, 2500);
  } catch (error) {
    if (error instanceof DOMException && error.name === 'AbortError') {
      exportPhase = 'idle';
      renderExportLabel();
    } else {
      exportPhase = 'error';
      renderExportLabel();
      showActionError(error);
    }
  } finally {
    exporting = false;
    setControlsEnabled(player !== null);
  }
}

function dispose(instance: Instance): void {
  instance.audioMixer.dispose();
  instance.sfx.dispose();
  instance.player.dispose();
  instance.video.destroy();
}

function bindPagehide(): void {
  if (pagehideBound) return;
  pagehideBound = true;
  window.addEventListener('pagehide', () => {
    pause();
    if (player && runtime) {
      dispose({
        player,
        runtime,
        audioMixer: audioMixer as PreviewAudioMixer,
        sfx: sfx as PreviewAudioSink,
        video: videoCache as VideoFrameCache,
        three: threeModule,
      });
    }
  }, { once: true });
}

/** Populates the project picker from the Studio's project list. */
async function loadProjects(): Promise<void> {
  try {
    const response = await fetch('/projects', { cache: 'no-store' });
    if (!response.ok) return;
    const payload = await response.json() as ProjectsPayload;
    projectCount = payload.projects.length;
    const options = payload.projects.map((project) => {
      const option = document.createElement('option');
      option.value = project.dir;
      option.textContent = project.name;
      return option;
    });
    // With no project selected, show a placeholder so nothing looks active;
    // picking an option triggers POST /project and loads that film.
    if (!payload.current) {
      const placeholder = document.createElement('option');
      placeholder.value = '';
      placeholder.textContent = t('project.choose');
      placeholder.disabled = true;
      placeholder.selected = true;
      options.unshift(placeholder);
    }
    projectSelect.replaceChildren(...options);
    if (payload.current) projectSelect.value = payload.current;
    projectSelect.disabled = payload.projects.length === 0;
  } catch {
    // Keep the picker hidden if the project list endpoint is unavailable.
  }
}

/** Switches the long-lived Studio to another project, then reloads the film. */
async function switchProject(dir: string): Promise<void> {
  projectSelect.disabled = true;
  setStatus('project.switching');
  try {
    const response = await fetch('/project', {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ dir }),
    });
    const body = await response.json().catch(() => ({}) as { ok?: boolean; error?: string });
    if (!response.ok || !body.ok) throw new Error(body.error ?? `HTTP ${response.status}`);
    await loadFilm(false);
  } catch (error) {
    showActionError(error instanceof Error
      ? t('project.switchFailed', { message: error.message })
      : t('project.switchFailed', { message: String(error) }));
    await loadProjects().catch(() => undefined);
  } finally {
    projectSelect.disabled = false;
  }
}

/**
 * Compiles a fresh player in the page and swaps it in only after it is ready.
 * A compile or validation error leaves the current player, frame and playback
 * position untouched; the caller reports the failure.
 */
async function loadFilm(preserveTime: boolean): Promise<ReadyState> {
  const generation = ++loadGeneration;
  const response = await fetch('/film?t=' + Date.now(), { cache: 'no-store' });
  const payload = (await response.json()) as FilmPayload;
  // Empty Studio: no project selected yet. Show the picker prompt, leave
  // controls off, and do not route this through the diagnostics path.
  if (payload.needProject) {
    emptyStudio = true;
    projectName = '';
    projectDir = '';
    setStatus(projectCount === 0 ? 'status.noProjects' : 'status.chooseProject');
    errorLabel.textContent = '';
    errorLabel.title = '';
    setControlsEnabled(false);
    reloadButton.disabled = true;
    host.__ticktoonReady = { ok: false, needProject: true };
    return { ok: false, needProject: true };
  }
  if (emptyStudio) {
    emptyStudio = false;
    reloadButton.disabled = false;
  }
  // Keep the picker in sync with the film the server is actually serving. The
  // server injects `dir` on every payload, including compile errors.
  projectName = payload.name ?? '';
  projectDir = payload.dir ?? '';
  if (payload.dir) {
    const option = Array.from(projectSelect.options).find((item) => item.value === payload.dir);
    if (option) projectSelect.value = payload.dir;
    else projectSelect.title = payload.name ?? '';
  } else if (payload.name) {
    projectSelect.title = payload.name;
  }
  if (payload.error || !payload.film) {
    return reportFailure(payload.error ?? `/film 返回 HTTP ${response.status}`, 'status.compileFailed');
  }

  setStatus('status.initializing');
  const three: ThreeModule | undefined = filmMayUseThree(payload.film as never) ? await loadThree() : undefined;
  const film = validateFilm(payload.film);

  // Draw straight onto the page surface: one canvas, no copy between painting
  // and capture.
  const surface = (width: number, height: number): HTMLCanvasElement => {
    const canvas = document.createElement('canvas');
    canvas.width = width;
    canvas.height = height;
    canvas.style.aspectRatio = `${width} / ${height}`;
    return canvas;
  };

  const video = new VideoFrameCache();
  const activeSfx = createPreviewAudioSink();
  const activeMixer = new PreviewAudioMixer(film, showAudioError);
  const active = new Player(film, {
    canvasFactory: surface,
    videoProvider: video,
    audio: activeSfx.sink,
    ...(three ? { three } : {}),
  });
  try {
    await Promise.all([active.ready, activeMixer.ready]);
  } catch (error) {
    active.dispose();
    activeMixer.dispose();
    activeSfx.dispose();
    video.destroy();
    throw error;
  }
  if (generation !== loadGeneration) {
    active.dispose();
    activeMixer.dispose();
    activeSfx.dispose();
    video.destroy();
    return { ok: false, error: 'superseded' };
  }

  const previous: Instance | null = player && runtime && audioMixer && sfx && videoCache
    ? { player, runtime, audioMixer, sfx, video: videoCache, three: threeModule }
    : null;
  const previousTime = currentTime;

  player = active;
  runtime = film;
  audioMixer = activeMixer;
  sfx = activeSfx;
  videoCache = video;
  threeModule = three;
  currentTime = Math.min(film.duration, Math.max(0, preserveTime ? previousTime : 0));
  mount.replaceChildren(active.canvas, ink);
  setControlsEnabled(true);
  layoutCanvas();

  try {
    await paint();
  } catch (error) {
    // A runtime error in the new film must not cost the last good frame.
    player = previous?.player ?? null;
    runtime = previous?.runtime ?? null;
    audioMixer = previous?.audioMixer ?? null;
    sfx = previous?.sfx ?? null;
    videoCache = previous?.video ?? null;
    threeModule = previous?.three;
    currentTime = previousTime;
    if (previous) mount.replaceChildren(previous.player.canvas, ink);
    else mount.replaceChildren(ink);
    setControlsEnabled(previous !== null);
    layoutCanvas();
    active.dispose();
    activeMixer.dispose();
    activeSfx.dispose();
    video.destroy();
    throw error;
  }

  if (previous) dispose(previous);
  bindPagehide();

  host.__ticktoonCapture = {
    canvas: active.canvas,
    seek: async (time: number) => {
      await seekTo(time);
    },
  };
  host.__ticktoonExport = async (options = {}) => {
    pause();
    return exportFilm(film, { ...(three ? { three } : {}), ...options });
  };

  clearDiagnostics();
  renderAudioList(film);
  renderCueList(film);
  updateOverview();
  layoutCanvas();
  await loadAnnotations();
  updateUi();
  const ready: ReadyState = {
    ok: true,
    width: film.width,
    height: film.height,
    fps: film.fps,
    duration: film.duration,
  };
  host.__ticktoonReady = ready;
  return ready;
}

async function updateFilm(): Promise<ReadyState> {
  const token = await acquireLock();
  const hadFrame = player !== null;
  try {
    cancelAnnotation();
    pause();
    const ready = await loadFilm(true);
    if (!ready.ok && !ready.needProject) {
      reportFailure(
        ready.error ?? t('status.compileFailed'),
        hadFrame ? 'status.compileFailedKeep' : 'status.startFailed',
      );
    }
    return ready;
  } catch (error) {
    return reportFailure(error, hadFrame ? 'status.updateFailedKeep' : 'status.startFailed');
  } finally {
    releaseLock(token);
  }
}

async function reloadFromButton(): Promise<void> {
  if (reloadButton.disabled) return;
  reloadButton.disabled = true;
  setStatus('status.reloading');
  try {
    await updateFilm();
  } finally {
    reloadButton.disabled = false;
  }
}

async function boot(): Promise<void> {
  await loadProjects();
  try {
    const ready = await loadFilm(false);
    if (!ready.ok && !ready.needProject) reportFailure(ready.error ?? t('status.startFailed'), 'status.startFailed');
  } catch (error) {
    reportFailure(error, 'status.startFailed');
  }
}

playButton.addEventListener('click', togglePlay);
previousButton.addEventListener('click', () => step(-1));
nextButton.addEventListener('click', () => step(1));
annotateButton.addEventListener('click', startAnnotation);
annotationSaveButton.addEventListener('click', () => {
  void saveAnnotation();
});
annotationCancelButton.addEventListener('click', cancelAnnotation);
annotationCopyButton.addEventListener('click', copyAnnotationInstruction);
annotationExpandButton.addEventListener('click', () => {
  annotationGuide.classList.toggle('expanded');
  renderAnnotationGuide();
});
showResolvedInput.addEventListener('change', renderAnnotations);
saveFrameButton.addEventListener('click', () => {
  void saveFrame();
});
setCoverButton.addEventListener('click', () => {
  void setCover();
});
infoProject.addEventListener('click', () => {
  void copyProjectPath();
});
exportButton.addEventListener('click', () => {
  void exportCurrent();
});
reloadButton.addEventListener('click', () => {
  void reloadFromButton();
});
localeButton.addEventListener('click', () => {
  setLocale(locale === 'zh' ? 'en' : 'zh');
});
projectSelect.addEventListener('change', () => {
  const dir = projectSelect.value;
  if (dir) void switchProject(dir);
});
seekInput.addEventListener('input', () => {
  pause();
  void seekTo(Number(seekInput.value)).catch((error: unknown) => reportFailure(error, 'status.runtimeError'));
});
for (const button of tabButtons) {
  button.addEventListener('click', () => {
    const name = button.dataset.tab;
    if (!name || button.hidden) return;
    selectTab(name);
    if (name === 'overview') updateOverview();
  });
}

ink.addEventListener('pointerdown', (event) => {
  if (!annotating || activePointer !== null || event.button !== 0) return;
  const point = annotationPoint(event);
  if (!point) return;
  const stroke = { color: '#ff5a5f', width: 0.0016, points: [point] };
  annotationStrokes.push(stroke);
  currentStroke = stroke;
  activePointer = event.pointerId;
  try {
    ink.setPointerCapture(event.pointerId);
  } catch {
    // Synthetic events may not support capture.
  }
  redrawInk();
  setControlsEnabled(true);
  event.preventDefault();
});

ink.addEventListener('pointermove', (event) => {
  if (!annotating || event.pointerId !== activePointer || !currentStroke) return;
  const samples = event.getCoalescedEvents?.() ?? [];
  for (const sample of samples.length ? samples : [event]) {
    const point = annotationPoint(sample, true);
    if (!point) continue;
    const last = currentStroke.points[currentStroke.points.length - 1];
    if (last && Math.hypot(point.x - last.x, point.y - last.y) < 0.0005) continue;
    currentStroke.points.push(point);
  }
  redrawInk();
  event.preventDefault();
});

ink.addEventListener('pointerup', (event) => {
  if (event.pointerId !== activePointer || !currentStroke) return;
  const point = annotationPoint(event, true);
  if (point) currentStroke.points.push(point);
  currentStroke = null;
  activePointer = null;
  redrawInk();
  setControlsEnabled(true);
  event.preventDefault();
});

ink.addEventListener('pointercancel', (event) => {
  if (event.pointerId !== activePointer) return;
  if (currentStroke) annotationStrokes = annotationStrokes.filter((stroke) => stroke !== currentStroke);
  currentStroke = null;
  activePointer = null;
  redrawInk();
  setControlsEnabled(true);
});

const mountResizeObserver = new ResizeObserver(() => layoutCanvas());
mountResizeObserver.observe(mount);

window.addEventListener('keydown', (event) => {
  if (annotating) {
    if (event.key === 'Escape') {
      cancelAnnotation();
      return;
    }
    const annotationTarget = event.target as HTMLElement | null;
    if (annotationTarget && (annotationTarget.tagName === 'INPUT' || annotationTarget.tagName === 'TEXTAREA')) return;
    if ((event.ctrlKey || event.metaKey) && event.key.toLowerCase() === 'z') {
      event.preventDefault();
      undoAnnotationStroke();
    }
    return;
  }
  const target = event.target as HTMLElement | null;
  if (target && (target.tagName === 'INPUT' || target.tagName === 'BUTTON')) return;
  if (event.key === ' ') {
    event.preventDefault();
    togglePlay();
  } else if (event.key === 'ArrowLeft') {
    event.preventDefault();
    step(-1);
  } else if (event.key === 'ArrowRight') {
    event.preventDefault();
    step(1);
  }
});

host.__ticktoonUpdate = updateFilm;
host.__ticktoonLock = acquireLock;
host.__ticktoonUnlock = releaseLock;
applyStaticStrings();
renderLocaleButton();
renderAnnotationGuide();
statusLabel.textContent = t(statusState.key, statusState.vars);
renderExportLabel();
setControlsEnabled(false);
void boot();
