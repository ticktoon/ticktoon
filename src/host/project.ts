/**
 * Reads a ticktoon project and compiles it into the one value the runtime takes.
 *
 * A project is three things on disk — `ticktoon.json` (canvas, fps, duration,
 * declared assets), `film.mjs` (the `tick(frame)` body) and `assets/` — and the
 * whole compile happens here in Node. The page never sees a module graph, only
 * the finished `code` string, which is why a project needs no bundler and no dev
 * server.
 */
import { readdir, readFile, stat } from 'node:fs/promises';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { compileFilm, type FilmDiagnostic, type FilmSourceFile } from '../compiler/index.js';
import type { FilmResourceType } from '../protocol.js';

export const CONFIG_FILE = 'ticktoon.json';
export const DEFAULT_ENTRY = 'film.ts';

const SOURCE_EXTENSIONS = new Set(['.ts', '.mts', '.mjs', '.js', '.cjs']);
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
  resources?: ResourceDeclaration[];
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
  return {
    width: config.width as number,
    height: config.height as number,
    fps: typeof config.fps === 'number' && config.fps > 0 ? config.fps : 30,
    duration: config.duration as number,
    ...(config.background ? { background: config.background } : {}),
    ...(typeof config.seed === 'number' ? { seed: config.seed } : {}),
    ...(config.entry ? { entry: config.entry } : {}),
    ...(Array.isArray(config.resources) ? { resources: config.resources } : {}),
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

/** Declared assets become same-origin URLs the page can fetch through `/asset`. */
function absoluteResource(resource: ResourceDeclaration, baseUrl: string): ResourceDeclaration {
  if (/^[a-z][a-z0-9+.-]*:/i.test(resource.src)) return resource;
  const relative = resource.src.replace(/^\.?\//, '');
  return { ...resource, src: `${baseUrl}/asset/${relative.split('/').map(encodeURIComponent).join('/')}` };
}

export interface FilmPayload {
  film?: unknown;
  error?: string;
}

export async function buildFilmPayload(dir: string, baseUrl: string): Promise<FilmPayload> {
  const config = await readProjectConfig(dir);
  const entry = config.entry ?? DEFAULT_ENTRY;
  const files = await collectSources(dir);
  if (!files.some((file) => file.path === entry)) {
    return { error: `找不到入口 ${entry}（项目 ${dir}）。先运行 npx ticktoon init，或在 ${CONFIG_FILE} 里改 entry` };
  }

  const compiled = await compileFilm(files, {
    entry,
    ...(config.resources ? { resources: config.resources.map(({ type, name, src }) => ({ type, name, src })) } : {}),
  });
  if (!compiled.ok) return { error: `film 编译失败：\n${formatDiagnostics(compiled.diagnostics)}` };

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
    },
  };
}

/** The `dist` directory that holds `code-page.html`, computed from this module's URL. */
export function packageDistDir(moduleUrl: string): string {
  return path.resolve(path.dirname(fileURLToPath(moduleUrl)), '..');
}
