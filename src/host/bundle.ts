/** Builds browser-deliverable Ticktoon project bundles without starting Chrome. */
import { copyFile, mkdir, readdir, readFile, rm, stat, writeFile } from 'node:fs/promises';
import path from 'node:path';
import { buildFilmPayload, listProjects, packageDistDir, readProjectConfig, type FilmPayload, type ProjectConfig } from './project.js';

const SKIPPED_DIRS = new Set(['node_modules', '.git', '.ticktoon', 'dist', 'out', 'build', 'site']);
/**
 * Files that cannot be shown as text. Everything else is read as UTF-8; these are
 * listed in `sources.json` by path and size only, so the gallery tree can show the
 * whole project instead of hiding half of it.
 */
const BINARY_EXTENSIONS = new Set([
  '.mp4', '.webm', '.mov', '.m4v', '.ogv',
  '.mp3', '.wav', '.m4a', '.aac', '.ogg', '.flac',
  '.png', '.jpg', '.jpeg', '.webp', '.avif', '.gif', '.ico', '.bmp',
  '.woff', '.woff2', '.ttf', '.otf',
  '.wasm', '.bin', '.zip', '.gz', '.pdf',
]);
/** Past this a "text" file is a data dump, not something to read in a side panel. */
const MAX_TEXT_BYTES = 256 * 1024;
/** Cover file name shared with the Studio's "set as cover" writer in `receiver.ts`. */
const POSTER_FILE = 'poster.jpg';

export interface SourceEntry {
  /** POSIX-style path relative to the project root. */
  path: string;
  /** UTF-8 contents; omitted for binary files, which the gallery only lists. */
  content?: string;
  size: number;
  /** True when the file cannot be shown as text. */
  binary?: boolean;
}

export interface BundleProject {
  name: string;
  title: string;
  /** Free-text credit from `ticktoon.json`; omitted when unset. */
  author?: string;
  /** One-line blurb from `ticktoon.json`; omitted when unset. */
  description?: string;
  film: string;
  sources: string;
  poster?: string;
  width: number;
  height: number;
  fps: number;
  duration: number;
}

export interface BundleResult {
  out: string;
  runtime: string;
  projects: BundleProject[];
  errors: Array<{ name: string; error: string }>;
}

async function exists(file: string): Promise<boolean> {
  try {
    return (await stat(file)).isFile();
  } catch {
    return false;
  }
}

async function isProject(dir: string): Promise<boolean> {
  return exists(path.join(dir, 'ticktoon.json'));
}

/**
 * Gallery title: the authored `title` from `ticktoon.json`, otherwise the
 * folder name read as a phrase (`cinematic-demo` → `Cinematic Demo`).
 *
 * The README heading is deliberately not used. `contract.ts` rewrites
 * `README.md` on every compile from the same shared template, so its H1 is
 * identical in every project and would title the whole gallery "ticktoon 项目".
 */
function projectTitle(config: ProjectConfig, name: string): string {
  const authored = config.title?.trim();
  if (authored) return authored;
  const derived = name
    .replace(/[-_]+/g, ' ')
    .replace(/\s+/g, ' ')
    .trim()
    .replace(/(^|\s)(\p{Ll})/gu, (_, lead: string, letter: string) => lead + letter.toUpperCase());
  return derived || name;
}

/**
 * Every file under the project, minus build output and `node_modules`.
 * Text files carry their contents; binary ones are listed with a size and a
 * `binary` flag so the gallery can grey them out instead of offering a click
 * that would show mojibake.
 */
async function collectSources(dir: string, out: string): Promise<SourceEntry[]> {
  const files: SourceEntry[] = [];
  async function walk(relative: string): Promise<void> {
    const current = path.join(dir, relative);
    const entries = await readdir(current, { withFileTypes: true });
    for (const entry of entries) {
      const child = path.join(relative, entry.name);
      const absolute = path.join(dir, child);
      if (absolute === out || absolute.startsWith(out + path.sep)) continue;
      if (entry.isDirectory()) {
        if (!SKIPPED_DIRS.has(entry.name)) await walk(child);
        continue;
      }
      if (!entry.isFile()) continue;
      if (entry.name.toLowerCase().endsWith('.d.ts')) continue;
      const info = await stat(absolute);
      const filePath = child.replace(/\\/g, '/');
      if (BINARY_EXTENSIONS.has(path.extname(entry.name).toLowerCase()) || info.size > MAX_TEXT_BYTES) {
        files.push({ path: filePath, size: info.size, binary: true });
        continue;
      }
      const buffer = await readFile(absolute);
      // Unknown extension that is not valid text either (NUL bytes give it away).
      if (buffer.includes(0)) {
        files.push({ path: filePath, size: info.size, binary: true });
        continue;
      }
      files.push({ path: filePath, size: info.size, content: buffer.toString('utf8') });
    }
  }
  await walk('');
  files.sort((a, b) => a.path.localeCompare(b.path));
  return files;
}

/** Copies the browser-safe engine modules; Node-only host tools stay out. */
async function copyRuntime(source: string, destination: string, relative = ''): Promise<void> {
  const entries = await readdir(path.join(source, relative), { withFileTypes: true });
  await mkdir(path.join(destination, relative), { recursive: true });
  for (const entry of entries) {
    const child = path.join(relative, entry.name);
    if (entry.isDirectory()) {
      if (entry.name === 'host' || entry.name === 'compiler') continue;
      await copyRuntime(source, destination, child);
      continue;
    }
    if (!entry.isFile()) continue;
    if (entry.name.endsWith('.map') || entry.name.endsWith('.d.ts') || entry.name === 'code-page.js') continue;
    if (!entry.name.endsWith('.js') && entry.name !== 'ENGINE_VERSION.txt') continue;
    await copyFile(path.join(source, child), path.join(destination, child));
  }
}

async function copyAssets(source: string, destination: string): Promise<void> {
  let entries;
  try {
    entries = await readdir(source, { withFileTypes: true });
  } catch {
    return;
  }
  await mkdir(destination, { recursive: true });
  for (const entry of entries) {
    const from = path.join(source, entry.name);
    const to = path.join(destination, entry.name);
    if (entry.isDirectory()) await copyAssets(from, to);
    else if (entry.isFile()) {
      await mkdir(path.dirname(to), { recursive: true });
      await copyFile(from, to);
    }
  }
}

function json(value: unknown): string {
  return `${JSON.stringify(value, null, 2)}\n`;
}

/** Point literal asset paths, including `__model:` layer keys, at the bundle. */
function rewriteModelPaths(code: string, publicDir: string): string {
  return code.replace(/(["'`])(__model:)?assets\/([^"'`]+)\1/g, `$1$2${publicDir}/assets/$3$1`);
}

/**
 * Bundles one project or every direct child project under `root`.
 * Generated URLs are relative to the HTML document that loads the bundle.
 */
export async function bundleProjects(root: string, out: string): Promise<BundleResult> {
  const sourceRoot = path.resolve(root);
  const output = path.resolve(out);
  const relativeToOutput = path.relative(output, sourceRoot);
  if (!relativeToOutput || (!relativeToOutput.startsWith('..') && !path.isAbsolute(relativeToOutput))) {
    throw new Error('输出目录不能是项目目录本身或它的父目录');
  }
  const projects = await isProject(sourceRoot)
    ? [{ name: path.basename(sourceRoot), dir: sourceRoot }]
    : await listProjects(sourceRoot);
  if (!projects.length) throw new Error(`找不到 Ticktoon 项目：${sourceRoot}`);

  await rm(output, { recursive: true, force: true });
  await mkdir(output, { recursive: true });
  await copyRuntime(packageDistDir(import.meta.url), path.join(output, 'runtime'));
  const result: BundleResult = { out: output, runtime: 'runtime', projects: [], errors: [] };
  for (const project of projects) {
    try {
      const config = await readProjectConfig(project.dir);
      const publicName = encodeURIComponent(project.name);
      const publicDir = `projects/${publicName}`;
      const destination = path.join(output, 'projects', project.name);
      const payload: FilmPayload = await buildFilmPayload(project.dir, publicDir);
      if (payload.error || !payload.film) throw new Error(payload.error ?? '编译完成但没有返回 film');
      const film = payload.film as Record<string, unknown>;
      if (typeof film.code === 'string') film.code = rewriteModelPaths(film.code, publicDir);
      await mkdir(destination, { recursive: true });
      await writeFile(path.join(destination, 'film.json'), json(film), 'utf8');
      const sources = await collectSources(project.dir, output);
      await writeFile(path.join(destination, 'sources.json'), json({ files: sources }), 'utf8');
      await copyAssets(path.join(project.dir, 'assets'), path.join(destination, 'assets'));
      let poster: string | undefined;
      const posterFile = path.join(project.dir, POSTER_FILE);
      if (await exists(posterFile)) {
        await copyFile(posterFile, path.join(destination, POSTER_FILE));
        poster = `${publicDir}/${POSTER_FILE}`;
      }
      result.projects.push({
        name: project.name,
        title: projectTitle(config, project.name),
        ...(config.author ? { author: config.author } : {}),
        ...(config.description ? { description: config.description } : {}),
        film: `${publicDir}/film.json`,
        sources: `${publicDir}/sources.json`,
        ...(poster ? { poster } : {}),
        width: config.width,
        height: config.height,
        fps: config.fps,
        duration: config.duration,
      });
    } catch (error) {
      result.errors.push({ name: project.name, error: error instanceof Error ? error.message : String(error) });
    }
  }
  result.projects.sort((a, b) => a.name.localeCompare(b.name));
  await writeFile(path.join(output, 'projects.json'), json({ projects: result.projects }), 'utf8');
  return result;
}
