/**
 * Reads a ticktoon project and compiles it into the one value the runtime takes.
 *
 * A project is three things on disk — `ticktoon.json` (canvas, fps, duration,
 * declared assets), `film.ts` and its local `.ts` modules (the `tick(frame)`
 * body) and `assets/` — and the whole compile happens here in Node. The page
 * never sees a module graph, only the finished `code` string, which is why a
 * project needs no bundler and no dev server.
 */
import { readdir, readFile, stat } from 'node:fs/promises';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { compileFilm, type FilmDiagnostic, type FilmSourceFile } from '../compiler/index.js';
import type { AudioEvent, Cue, CueChar, FilmResourceType } from '../protocol.js';
import { syncProjectContract } from './contract.js';

export const CONFIG_FILE = 'ticktoon.json';
export const DEFAULT_ENTRY = 'film.ts';
const TIME_EPSILON = 1e-6;

const SOURCE_EXTENSIONS = new Set(['.ts']);
const SKIPPED_DIRS = new Set(['node_modules', '.git', '.ticktoon', 'dist', 'out', 'build']);

export interface ResourceDeclaration {
  type: FilmResourceType;
  name: string;
  src: string;
}

export interface ProjectConfig {
  width: number;
  height: number;
  fps: number;
  duration: number;
  background?: string;
  seed?: number;
  entry?: string;
  /** Project-relative path to the timeline file, e.g. "timeline.json". */
  timeline?: string;
  resources?: ResourceDeclaration[];
  /**
   * Hand-written presentation metadata. Only galleries read these: the film
   * itself never renders them, and a project without them still works.
   * `title` falls back to the folder name read as a phrase.
   */
  title?: string;
  author?: string;
  description?: string;
}

/** One file-audio event as authored in timeline.json. Duration defaults to the film end. */
interface TimelineAudioEvent {
  id?: string;
  src: string;
  at: number;
  duration?: number;
  role?: AudioEvent['role'];
  volume?: number;
  sourceStart?: number;
  fadeIn?: number;
  fadeOut?: number;
}

/** One subtitle/narration cue as authored in timeline.json. chars are optional. */
interface TimelineCue {
  text: string;
  start: number;
  end: number;
  chars?: CueChar[];
}

interface TimelineData {
  audio: AudioEvent[];
  cues: Cue[];
}

async function exists(file: string): Promise<boolean> {
  try {
    await stat(file);
    return true;
  } catch {
    return false;
  }
}

/** Walks up from `start` until a `ticktoon.json` shows up. */
export async function findProject(start: string): Promise<string | null> {
  let current = path.resolve(start);
  for (let depth = 0; depth < 8; depth += 1) {
    if (await exists(path.join(current, CONFIG_FILE))) return current;
    const parent = path.dirname(current);
    if (parent === current) return null;
    current = parent;
  }
  return null;
}

export interface ProjectEntry {
  /** Folder name, shown in the Studio project picker. */
  name: string;
  /** Absolute path to the project directory. */
  dir: string;
}

/**
 * Lists the ticktoon projects directly under `root`. Only one level deep: the
 * configured projects parent is expected to hold project folders, not nested
 * trees. Directories without `ticktoon.json` are skipped.
 */
export async function listProjects(root: string): Promise<ProjectEntry[]> {
  let entries;
  try {
    entries = await readdir(root, { withFileTypes: true });
  } catch {
    return [];
  }
  const projects: ProjectEntry[] = [];
  for (const entry of entries) {
    if (!entry.isDirectory() || SKIPPED_DIRS.has(entry.name)) continue;
    const dir = path.join(root, entry.name);
    if (!(await exists(path.join(dir, CONFIG_FILE)))) continue;
    projects.push({ name: entry.name, dir });
  }
  projects.sort((a, b) => a.name.localeCompare(b.name));
  return projects;
}

export async function readProjectConfig(dir: string): Promise<ProjectConfig> {
  const file = path.join(dir, CONFIG_FILE);
  let raw: string;
  try {
    raw = await readFile(file, 'utf8');
  } catch {
    throw new Error(`找不到 ${CONFIG_FILE}（${file}）。先运行 npx ticktoon init`);
  }
  let parsed: unknown;
  try {
    parsed = JSON.parse(raw);
  } catch (error) {
    throw new Error(`${CONFIG_FILE} 不是合法 JSON：${error instanceof Error ? error.message : String(error)}`);
  }
  const config = parsed as Partial<ProjectConfig>;
  for (const key of ['width', 'height', 'duration'] as const) {
    if (typeof config[key] !== 'number' || !Number.isFinite(config[key] as number)) {
      throw new Error(`${CONFIG_FILE} 缺少 ${key}（数字）`);
    }
  }
  if (config.timeline !== undefined && (typeof config.timeline !== 'string' || !config.timeline.trim())) {
    throw new Error(`${CONFIG_FILE} 的 timeline 必须是文件路径字符串`);
  }
  for (const key of ['title', 'author', 'description'] as const) {
    if (config[key] !== undefined && typeof config[key] !== 'string') {
      throw new Error(`${CONFIG_FILE} 的 ${key} 必须是字符串`);
    }
  }
  // Blank means "not written yet" rather than an empty label: templates ship
  // these fields empty so authors can see them and fill them in.
  const text = (value: string | undefined): string | undefined => {
    const trimmed = value?.trim();
    return trimmed ? trimmed : undefined;
  };
  return {
    width: config.width as number,
    height: config.height as number,
    fps: typeof config.fps === 'number' && config.fps > 0 ? config.fps : 30,
    duration: config.duration as number,
    ...(config.background ? { background: config.background } : {}),
    ...(typeof config.seed === 'number' ? { seed: config.seed } : {}),
    ...(config.entry ? { entry: config.entry } : {}),
    ...(config.timeline ? { timeline: config.timeline } : {}),
    ...(Array.isArray(config.resources) ? { resources: config.resources } : {}),
    ...(text(config.title) ? { title: text(config.title) as string } : {}),
    ...(text(config.author) ? { author: text(config.author) as string } : {}),
    ...(text(config.description) ? { description: text(config.description) as string } : {}),
  };
}

async function collectSources(dir: string, prefix = ''): Promise<FilmSourceFile[]> {
  const files: FilmSourceFile[] = [];
  const entries = await readdir(path.join(dir, prefix), { withFileTypes: true });
  for (const entry of entries) {
    const relative = prefix ? `${prefix}/${entry.name}` : entry.name;
    if (entry.isDirectory()) {
      if (SKIPPED_DIRS.has(entry.name)) continue;
      files.push(...(await collectSources(dir, relative)));
      continue;
    }
    if (!entry.isFile()) continue;
    if (!SOURCE_EXTENSIONS.has(path.extname(entry.name))) continue;
    // Type declarations describe the project but never contribute runtime code.
    if (entry.name.toLowerCase().endsWith('.d.ts')) continue;
    files.push({ path: relative, source: await readFile(path.join(dir, relative), 'utf8') });
  }
  return files;
}

function formatDiagnostics(diagnostics: FilmDiagnostic[]): string {
  return diagnostics
    .filter((diagnostic) => diagnostic.severity === 'error')
    .map((diagnostic) => {
      const where = [diagnostic.file, diagnostic.line, diagnostic.column].filter((part) => part !== undefined).join(':');
      const head = `${where || 'film'} ${diagnostic.code} ${diagnostic.message}`;
      // A fix is printed as its own indented block so multi-line JSON stays pasteable.
      if (!diagnostic.fix) return head;
      return `${head}\n  fix: ${diagnostic.fix.split('\n').join('\n       ')}`;
    })
    .join('\n');
}

const ASSET_PREFIX = 'assets/';

function isRemoteSrc(src: string): boolean {
  return /^[a-z][a-z0-9+.-]*:/i.test(src);
}

/** Normalizes an author src to a project-relative path inside `assets/`. */
function assetRelative(src: string): string {
  const relative = src.replace(/^\.?\//, '');
  if (relative === 'assets' || !relative.startsWith(ASSET_PREFIX)) {
    throw new Error(`项目文件必须放在 assets/ 下：${src}\nfix: 把 "src" 改成 "assets/..."，或使用绝对远程 URL`);
  }
  return relative;
}

/** Project-relative asset paths become same-origin `/assets/` URLs. */
function absoluteSrc(src: string, baseUrl: string): string {
  if (isRemoteSrc(src)) return src;
  const relative = assetRelative(src);
  const name = relative.slice(ASSET_PREFIX.length);
  return `${baseUrl}/assets/${name.split('/').map(encodeURIComponent).join('/')}`;
}

/** Declared assets become same-origin URLs the page can fetch through `/assets`. */
function absoluteResource(resource: ResourceDeclaration, baseUrl: string): ResourceDeclaration {
  return { ...resource, src: absoluteSrc(resource.src, baseUrl) };
}

/** Resolves a project-relative file, refusing paths that escape the project root. */
function resolveProjectFile(dir: string, relative: string): string {
  const root = path.resolve(dir);
  const file = path.resolve(root, relative.replace(/^\.?\//, ''));
  if (file !== root && !file.startsWith(root + path.sep)) {
    throw new Error(`路径不能离开项目目录：${relative}`);
  }
  return file;
}

function resolveAssetFile(dir: string, src: string): string {
  return resolveProjectFile(dir, assetRelative(src));
}

function isNumber(value: unknown): value is number {
  return typeof value === 'number' && Number.isFinite(value);
}

async function readTimeline(dir: string, relative: string, duration: number, baseUrl: string): Promise<TimelineData> {
  const file = resolveProjectFile(dir, relative);
  let raw: string;
  try {
    raw = await readFile(file, 'utf8');
  } catch {
    throw new Error(`找不到 timeline：${relative}\nfix: 把文件名改成 ${relative}，或在 ticktoon.json 中删除 "timeline"`);
  }

  let parsed: unknown;
  try {
    parsed = JSON.parse(raw);
  } catch (error) {
    throw new Error(`${relative} 不是合法 JSON：${error instanceof Error ? error.message : String(error)}`);
  }
  const root = parsed as { audio?: unknown; cues?: unknown };
  if (!root || typeof root !== 'object' || Array.isArray(root)) {
    throw new Error(`${relative} 顶层必须是对象，例如 { "audio": [], "cues": [] }`);
  }

  const audioInput = root.audio ?? [];
  const cuesInput = root.cues ?? [];
  if (!Array.isArray(audioInput)) throw new Error(`${relative}: audio 必须是数组`);
  if (!Array.isArray(cuesInput)) throw new Error(`${relative}: cues 必须是数组`);

  const audio: AudioEvent[] = [];
  for (const [index, entry] of audioInput.entries()) {
    const event = entry as Partial<TimelineAudioEvent>;
    const where = `${relative}: audio[${index}]`;
    if (typeof event.src !== 'string' || !event.src.trim()) {
      throw new Error(`${where} 缺少 src\nfix: 写成 "assets/voice.mp3" 这类项目相对路径`);
    }
    if (!isNumber(event.at) || event.at < 0) {
      throw new Error(`${where}.at 必须是非负秒数`);
    }
    const at = event.at;
    const length = event.duration === undefined ? duration - at : event.duration;
    if (!isNumber(length) || length <= 0) {
      throw new Error(`${where}.duration 必须大于 0，或省略以默认到影片结尾`);
    }
    if (at + length > duration + TIME_EPSILON) {
      throw new Error(`${where} 超出影片时长 ${duration}s\nfix: 把 at 或 duration 调小`);
    }

    if (!isRemoteSrc(event.src)) {
      const local = resolveAssetFile(dir, event.src);
      try {
        const info = await stat(local);
        if (!info.isFile()) throw new Error('not a file');
      } catch {
        throw new Error(`${where} 找不到文件 ${event.src}\nfix: 把文件放到 ${event.src}，或修改 "src"`);
      }
    }

    audio.push({
      ...(event.id ? { id: event.id } : {}),
      src: absoluteSrc(event.src, baseUrl),
      at,
      duration: length,
      ...(event.role ? { role: event.role } : {}),
      ...(event.volume !== undefined ? { volume: event.volume } : {}),
      ...(event.sourceStart !== undefined ? { sourceStart: event.sourceStart } : {}),
      ...(event.fadeIn !== undefined ? { fadeIn: event.fadeIn } : {}),
      ...(event.fadeOut !== undefined ? { fadeOut: event.fadeOut } : {}),
    });
  }

  const cues: Cue[] = [];
  for (const [index, entry] of cuesInput.entries()) {
    const cue = entry as Partial<TimelineCue>;
    const where = `${relative}: cues[${index}]`;
    if (typeof cue.text !== 'string') throw new Error(`${where}.text 必须是字符串`);
    if (!isNumber(cue.start) || cue.start < 0) throw new Error(`${where}.start 必须是非负秒数`);
    if (!isNumber(cue.end) || cue.end < cue.start) throw new Error(`${where}.end 必须大于等于 start`);
    if (cue.end > duration + TIME_EPSILON) {
      throw new Error(`${where} 超出影片时长 ${duration}s\nfix: 把 end 调小`);
    }
    cues.push({
      text: cue.text,
      start: cue.start,
      end: cue.end,
      chars: Array.isArray(cue.chars) ? cue.chars : [],
    });
  }
  cues.sort((a, b) => a.start - b.start || a.end - b.end);

  return { audio, cues };
}

export interface FilmPayload {
  film?: unknown;
  error?: string;
  /** Project folder name, shown in the Studio top bar. Never a full path. */
  name?: string;
  /** Absolute project directory currently served, for the Studio picker. */
  dir?: string;
}

async function collectAssetFiles(dir: string): Promise<string[]> {
  const root = path.join(dir, 'assets');
  const files: string[] = [];
  async function walk(prefix: string): Promise<void> {
    let entries;
    try {
      entries = await readdir(path.join(root, prefix), { withFileTypes: true });
    } catch {
      return;
    }
    for (const entry of entries) {
      const relative = `${prefix}${entry.name}`.replace(/\\/g, '/');
      if (entry.isDirectory()) {
        await walk(`${relative}/`);
        continue;
      }
      if (entry.isFile()) files.push(`assets/${relative}`);
    }
  }
  await walk('');
  return files;
}

export async function buildFilmPayload(dir: string, baseUrl: string): Promise<FilmPayload> {
  // Every compile path runs through here — CLI compile, shot, sheet, render and
  // the Studio's reload — so this is where the project's short contract is
  // re-aligned with the installed engine. Upgrading is `npm i -D ticktoon@...`
  // and then any command; nobody has to remember a separate step.
  await syncProjectContract(dir).catch(() => undefined);
  // Attach the folder name once for every return path (including compile
  // errors) so the Studio can label itself even when the film is broken.
  const payload = await compileFilmPayload(dir, baseUrl);
  return { name: path.basename(dir), dir, ...payload };
}

async function compileFilmPayload(dir: string, baseUrl: string): Promise<FilmPayload> {
  const config = await readProjectConfig(dir);
  const entry = config.entry ?? DEFAULT_ENTRY;
  if (!entry.toLowerCase().endsWith('.ts') || entry.toLowerCase().endsWith('.d.ts')) {
    return {
      error: `入口必须是 TypeScript 源文件（当前 ${entry}）。把文件改名为 film.ts，并在 ${CONFIG_FILE} 中设置 "entry": "film.ts"`,
    };
  }
  const files = await collectSources(dir);
  if (!files.some((file) => file.path === entry)) {
    return { error: `找不到入口 ${entry}（项目 ${dir}）。先运行 npx ticktoon init，或在 ${CONFIG_FILE} 里改 entry` };
  }

  const assets = await collectAssetFiles(dir);
  for (const resource of config.resources ?? []) {
    if (isRemoteSrc(resource.src)) continue;
    try {
      assetRelative(resource.src);
    } catch (error) {
      return { error: error instanceof Error ? error.message : String(error) };
    }
    try {
      const local = resolveAssetFile(dir, resource.src);
      if (!(await stat(local)).isFile()) throw new Error('not a file');
    } catch {
      return { error: `资源 ${resource.name} 找不到文件 ${resource.src}\nfix: 把文件放到 ${resource.src}，或修改 "src"` };
    }
  }

  const compiled = await compileFilm(files, {
    entry,
    assets,
    ...(config.resources ? { resources: config.resources.map(({ type, name, src }) => ({ type, name, src })) } : {}),
  });
  if (!compiled.ok) return { error: `film 编译失败：\n${formatDiagnostics(compiled.diagnostics)}` };

  let timeline: TimelineData = { audio: [], cues: [] };
  if (config.timeline) {
    try {
      timeline = await readTimeline(dir, config.timeline, config.duration, baseUrl);
    } catch (error) {
      return { error: `timeline 读取失败：\n${error instanceof Error ? error.message : String(error)}` };
    }
  }

  return {
    film: {
      width: config.width,
      height: config.height,
      fps: config.fps,
      duration: config.duration,
      ...(config.background ? { background: config.background } : {}),
      ...(typeof config.seed === 'number' ? { seed: config.seed } : {}),
      code: compiled.code,
      ...(compiled.sourceMap ? { sourceMap: compiled.sourceMap } : {}),
      ...(config.resources ? { resources: config.resources.map((resource) => absoluteResource(resource, baseUrl)) } : {}),
      audio: timeline.audio,
      cues: timeline.cues,
    },
  };
}

/** The `dist` directory that holds `code-page.html`, computed from this module's URL. */
export function packageDistDir(moduleUrl: string): string {
  return path.resolve(path.dirname(fileURLToPath(moduleUrl)), '..');
}
