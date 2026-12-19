/** Builds browser-deliverable Ticktoon project bundles without starting Chrome. */
import { copyFile, mkdir, readdir, readFile, rm, stat, writeFile } from 'node:fs/promises';
import path from 'node:path';
import { buildFilmPayload, listProjects, packageDistDir, readProjectConfig, type FilmPayload } from './project.js';

const SKIPPED_DIRS = new Set(['node_modules', '.git', '.ticktoon', 'dist', 'out', 'build', 'site']);
const SOURCE_EXTENSIONS = new Set(['.ts', '.json', '.md', '.txt', '.css', '.html']);

export interface BundleProject {
  name: string;
  title: string;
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

function projectTitle(files: Array<{ path: string; content: string }>, fallback: string): string {
  const readme = files.find((file) => /^readme\.md$/i.test(file.path));
  if (!readme) return fallback;
  const heading = readme.content.split(/\r?\n/).find((line) => /^#\s+/.test(line));
  return heading ? heading.replace(/^#\s+/, '').trim() || fallback : fallback;
}

async function collectSources(dir: string, out: string): Promise<Array<{ path: string; content: string }>> {
  const files: Array<{ path: string; content: string }> = [];
  async function walk(relative: string): Promise<void> {
    const current = path.join(dir, relative);
    const entries = await readdir(current, { withFileTypes: true });
    for (const entry of entries) {
      const child = path.join(relative, entry.name);
      const absolute = path.join(dir, child);
      if (absolute === out || absolute.startsWith(out + path.sep)) continue;
      if (entry.isDirectory()) {
        if (!SKIPPED_DIRS.has(entry.name)) await walk(child);
      } else if (entry.isFile() && SOURCE_EXTENSIONS.has(path.extname(entry.name).toLowerCase())) {
        if (entry.name.toLowerCase().endsWith('.d.ts')) continue;
        files.push({ path: child.replace(/\\/g, '/'), content: await readFile(absolute, 'utf8') });
      }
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

/** api.model() takes a literal path; point those literals at the bundled assets. */
function rewriteModelPaths(code: string, publicDir: string): string {
  return code.replace(/(["'`])assets\/([^"'`]+)\1/g, `$1${publicDir}/assets/$2$1`);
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
      for (const candidate of ['poster.jpg', 'poster.png', 'poster.webp']) {
        const from = path.join(project.dir, candidate);
        if (!(await exists(from))) continue;
        await copyFile(from, path.join(destination, candidate));
        poster = `${publicDir}/${candidate}`;
        break;
      }
      result.projects.push({
        name: project.name,
        title: projectTitle(sources, project.name),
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
