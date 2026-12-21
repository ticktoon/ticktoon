#!/usr/bin/env node
/**
 * ticktoon CLI.
 *
 * `ticktoon <name>` creates a project; `ticktoon init` initializes the current
 * directory. The workbench is the project editor in the shared host browser,
 * not a file watcher: after editing, explicitly reload or run shot/render.
 */
import { spawn } from 'node:child_process';
import { mkdir, open, readdir, stat, writeFile } from 'node:fs/promises';
import path from 'node:path';
import process from 'node:process';
import { fileURLToPath } from 'node:url';
import { buildFilmPayload, bundleProjects, clearResolvedAnnotations, clearWorkbenchState, closeDetachedHeadlessBrowser, deleteAnnotation, ensureBrowser, findProject, initProject, openSession, readAnnotations, readProjectConfig, readUserSettings, readWorkbenchFile, readWorkbenchState, shutdownBrowser, updateAnnotation, writeUserSettings, writeWorkbenchState } from '../dist/host/index.js';

const VALUE_FLAGS = new Set(['out', 'columns', 'url', 'project', 'evenly', 'template', 'projects-root', 'bitrate', 'quantizer']);
const BOOLEAN_FLAGS = new Set(['json', 'all', 'resolved', 'force', 'no-install', 'detach', 'open', 'no-open', 'status']);

// Workbenches (Studios) bind a predictable loopback port so their URL survives
// restarts and can be discovered by probing. Batch commands never use it.
const WORKBENCH_PORT = 3473;

function parseArgs(argv) {
  const flags = {};
  const positional = [];
  for (let index = 0; index < argv.length; index += 1) {
    const item = argv[index];
    if (!item.startsWith('--')) {
      positional.push(item);
      continue;
    }
    const body = item.slice(2);
    const split = body.indexOf('=');
    if (split !== -1) {
      flags[body.slice(0, split)] = body.slice(split + 1);
      continue;
    }
    const next = argv[index + 1];
    if (next !== undefined && !next.startsWith('--') && !BOOLEAN_FLAGS.has(body)) {
      flags[body] = next;
      index += 1;
    } else {
      flags[body] = true;
    }
  }
  return { flags, positional };
}

/**
 * Finds the command/project token even when flags come first. Value flags are
 * skipped while scanning, so `--project my-film workbench` behaves like
 * `workbench --project my-film`.
 */
function splitCommand(argv) {
  for (let index = 0; index < argv.length; index += 1) {
    const item = argv[index];
    if (item.startsWith('-')) {
      const body = item.slice(2);
      if (item.startsWith('--') && !item.includes('=') && VALUE_FLAGS.has(body)) index += 1;
      continue;
    }
    return {
      rawCommand: item,
      rest: [...argv.slice(0, index), ...argv.slice(index + 1)],
    };
  }
  return { rawCommand: null, rest: argv };
}

function parseTimes(positional) {
  const times = [];
  for (const item of positional) {
    const value = Number(item);
    if (!Number.isFinite(value)) throw new Error(`不是有效的时间点：${item}`);
    times.push(value);
  }
  if (!times.length) throw new Error('至少给一个时间点，例如：ticktoon shot 1.2 4.6');
  return times;
}

/**
 * `--bitrate 10M`：目标视频码率，单位 bps；支持纯数字或 k / M 后缀（如 8000k、10M）。
 */
function parseBitrate(raw) {
  if (typeof raw !== 'string') throw new Error('--bitrate 需要一个码率值，例如 --bitrate 10M 或 --bitrate 10000000');
  const match = /^(\d+(?:\.\d+)?)([kKmM])?$/.exec(raw.trim());
  if (!match) throw new Error(`--bitrate 不是有效的码率：${raw}（示例：10M、8000k、10000000）`);
  const factor = match[2] ? (match[2].toLowerCase() === 'm' ? 1_000_000 : 1_000) : 1;
  const bitrate = Math.round(Number(match[1]) * factor);
  if (!Number.isSafeInteger(bitrate) || bitrate <= 0) throw new Error(`--bitrate 必须大于 0：${raw}`);
  return bitrate;
}

/**
 * `--quantizer 16`：固定量化器，0–51，数值越小越清晰、码率越高（默认 20）。
 */
function parseQuantizer(raw) {
  if (typeof raw !== 'string' || !/^\d+$/.test(raw.trim())) {
    throw new Error(`--quantizer 需要 0–51 的整数：${raw}`);
  }
  const quantizer = Number(raw.trim());
  if (quantizer > 51) throw new Error(`--quantizer 超出范围（0–51）：${raw}`);
  return quantizer;
}

/**
 * `--evenly N` 把片长等分成 N 段，取每段中点。
 *
 * 不取端点：带淡入淡出的片子，0s 和末帧恒为黑帧，联系表会有 2 格纯属浪费。
 * 中点采样让每格都落在自己负责的那一段的中心，需要端点时直接传时间点。
 */
function evenlyTimes(config, count) {
  if (!Number.isInteger(count) || count < 1) throw new Error('--evenly 需要一个正整数，例如 --evenly=5');
  const step = config.duration / count;
  return Array.from({ length: count }, (_, index) => Number(((index + 0.5) * step).toFixed(3)));
}

function formatBytes(bytes) {
  return bytes >= 1048576 ? `${(bytes / 1048576).toFixed(2)} MB` : `${Math.round(bytes / 1024)} KB`;
}

function printUsage() {
  process.stdout.write([
    '用法：ticktoon [项目名] [命令]',
    '',
    '  <项目名>               新建独立项目文件夹并初始化（init <项目名> 的简写）',
    '  init [目录] [--force] [--open] [--template=starter|intro]  初始化/刷新；--open 打开编辑器',
    '  workbench [目录] [--detach] [--no-open] [--status]  打开编辑器；目录传 . 时，当前目录是项目就打开项目，否则列出当前目录下的所有项目；可不带目录，先开工作台再从页面下拉框选项目；单个常驻 studio 服务多个项目，带目录复用时会原地切项目并尝试刷新受管 Chrome 页面（找不到标签页则返回 URL 提示手动刷新，不新开 Chrome）；--no-open 不弹窗口、只打印 URL（交给用户自己打开）；--detach 后台启动并返回 URL；--status 只探测工作台状态并输出 JSON，不启动',
    '  config [--projects-root=<目录>]  查看/设置 studio 项目下拉框扫描的父目录；传空值清除',
    '  reload                 重新编译并刷新当前工作台页面（仅附加受管 Chrome，找不到标签页则提示手动刷新）',
    '  compile [目录]         多文件合成编译与资源检查，不启动浏览器（--out 输出 JS）',
    '  bundle [目录] --out=<目录>  将一个项目或项目集合打包成浏览器可部署的影片 Bundle，不启动 Chrome',
    '  shot   <时间...>       截若干帧为 JPEG（--png 改无损），输出到 .ticktoon/shots',
    '  sheet  [时间...]       联系表；--evenly=5 按片长等分取每段中点帧，--columns=3',
    '  render [--out=a.mp4] [--quantizer=N | --bitrate=10M]   渲染整片并写 MP4',
    '        默认按 quantizer 20 编码（画质优先，码率随内容浮动）；--quantizer 越小越清晰（如 16），--bitrate 可指定目标码率（如 10M）',
    '  feedback [--json]      列出未处理圈注；resolve/dismiss/delete <id>',
    '  close                  停止当前 workbench 并关闭宿主浏览器，同时清理失效状态',
    '',
    '  --project <目录>       指定项目根目录；shot/sheet/render/feedback 等可用',
    '  未指定目录时：workbench 可从页面选择项目（扫描 config --projects-root 的父目录）；其余命令先从当前目录向上查找，否则用当前 studio 显示的项目',
    '',
    '同一时刻只有一个常驻 studio，可在页面顶栏下拉框切换项目；切换不会关闭 studio。',
    '项目下拉框扫描 config --projects-root 指定的父目录（未设置则取当前项目的父目录）。',
    '代码修改后运行 reload；shot/sheet/render 使用独立临时会话，需要审片时显式启动 workbench。',
  ].join('\n') + '\n');
}

function printAccessCard(dir, film) {
  const relative = path.relative(process.cwd(), dir) || '.';
  const cdTarget = /\s/.test(relative) ? `"${relative}"` : relative;
  const lines = [
    '',
    `接入卡（${relative}）`,
    ...(relative === '.' ? [] : ['', `  进入项目：cd ${cdTarget}`]),
    '',
    '  影片是一个函数：film.ts 里的 export function tick(frame)',
    '  时间只能由 frame 推导（t = frame / fps），禁止时钟、Math.random、模块级可变状态',
    '  ctx / api / audio 是仅有的三个自由变量，类型来自 ticktoon/film',
    '',
    '  api.frame  api.t  api.fps  api.d  api.W  api.H  api.cues  api.seed',
    '  api.random()                        可重放的 Math.random，零参数，每次返回 0..1 的数',
    '  api.image(name)  api.data(name)  api.video(name, sourceTime)',
    '  api.canvas(w, h)                    离屏画布 { ctx, width, height, blit }',
    '  api.THREE  api.renderer  api.three(key, opts)  api.model(src, opts)',
    "  audio.sfx('pcm', { data, rate, gain, pan, loop, dur })",
    '  timeline.json                        文件音频（BGM/旁白）与字幕 cues',
    '  多文件：film.ts 调度 scenes/scene1.ts、scene2.ts；共享同一 ctx/api/audio',
    "  GLB：api.model('assets/glb/scene.glb', opts) 直接传路径，无需 resources 声明",
    '',
    '  npm run check                       类型 + 多文件合成编译，不启动浏览器',
    '  npx ticktoon shot 0.5 3 7.5         自查，出 JPEG（--png 改无损）',
    '  npx ticktoon sheet --evenly 5 --columns 3',
    '  npx ticktoon render --out out/film.mp4',
    '  npx ticktoon reload                改完代码后主动刷新编辑器',
    '  npx ticktoon workbench             打开编辑器（可不带目录，进页面再选项目；--detach 后台常驻；--no-open 不弹窗口；--status 只探测状态）',
    '  npx ticktoon workbench .   打开当前项目；当前目录是项目集合时，列出其中所有项目',
    '  npx ticktoon config --projects-root=<目录>   设置 studio 项目下拉框的扫描父目录',
  ];
  if (film) lines.push('', `  当前 film：${film.width}×${film.height} · ${film.fps} fps · ${film.duration.toFixed(2)}s`);
  process.stdout.write(lines.join('\n') + '\n');
}

const KNOWN_COMMANDS = new Set([
  'init', 'workbench', 'compile', 'bundle', 'shot', 'sheet', 'render',
  'feedback', 'open', 'reload', 'close', 'config', 'help', '--help', '-h',
]);

/**
 * Resolves the project root. Without an explicit path, preserve the usual
 * "run it from anywhere inside the project" lookup. An explicit path must be
 * the project root itself, so a typo cannot silently fall back to an ancestor.
 */
async function currentProject(flags = {}, explicitDir = null) {
  if (explicitDir && typeof flags.project === 'string') {
    throw new Error('项目目录只能指定一个：[目录] 或 --project');
  }
  if (flags.project === true) throw new Error('--project 需要一个目录');
  const requested = explicitDir ?? (typeof flags.project === 'string' ? flags.project : null);
  if (requested) {
    const dir = path.resolve(process.cwd(), requested);
    if (!(await isProjectDir(dir))) {
      throw new Error(`指定目录不是 ticktoon 项目：${dir}\nfix: 先运行 npx ticktoon init ${dir}`);
    }
    return dir;
  }
  const local = await findProject(process.cwd());
  if (local) return local;
  const active = await readWorkbenchState();
  return active && await isProjectDir(active.dir) ? active.dir : null;
}

function missingProjectError() {
  return new Error('找不到 ticktoon 项目：进入项目目录，或用 --project <目录> 指定；新建项目运行 npx ticktoon init <目录>');
}

async function directoryEntries(dir) {
  try {
    return await readdir(dir);
  } catch {
    return null;
  }
}

async function isProjectDir(dir) {
  try {
    return (await stat(path.join(dir, 'ticktoon.json'))).isFile();
  } catch {
    return false;
  }
}

async function findChildProjects(dir) {
  let entries;
  try {
    entries = await readdir(dir, { withFileTypes: true });
  } catch {
    return [];
  }
  const projects = [];
  for (const entry of entries) {
    if (!entry.isDirectory()) continue;
    const child = path.join(dir, entry.name);
    if (await isProjectDir(child)) projects.push(child);
  }
  return projects;
}

async function createProject(dir, flags, template) {
  const result = await initProject(dir, {
    install: flags['no-install'] !== true,
    force: flags.force === true,
    template,
  });
  process.stdout.write(`ticktoon 项目已创建：${result.dir}\n`);
  if (result.created.length) process.stdout.write(`  新建  ${result.created.join('、')}\n`);
  if (result.kept.length) process.stdout.write(`  保留  ${result.kept.join('、')}（已存在，未覆盖）\n`);
  printArchived(result);
  process.stdout.write(`  依赖  ${result.installed ? '已安装' : '未安装（运行 npm install，或加 --no-install 跳过）'}\n`);
  printAccessCard(result.dir, null);
}

/**
 * Older engines copied the long contract into the project, where it froze at the
 * version that scaffolded it. It now ships with the engine, so init moves the
 * stale copy aside instead of deleting anything.
 */
function printArchived(result) {
  if (!result.archived) return;
  process.stdout.write(`  旧契约  ${result.archived}（AGENTS.md 改为随引擎走，见 README.md）\n`);
}

/**
 * Resolves the projects parent folder: the user-configured `projectsRoot`, or
 * the parent of the current project when unset. This is what the Studio picker
 * scans and what POST /project validates against.
 */
async function resolveProjectsRoot(dir) {
  const settings = await readUserSettings();
  return settings.projectsRoot ?? (dir ? path.dirname(dir) : process.cwd());
}

/** Updates a live Studio's picker root without changing the shown project. */
async function updateStudioProjectsRoot(url, projectsRoot) {
  const response = await fetch(new URL('/projects-root', url), {
    method: 'POST',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify({ projectsRoot }),
    signal: AbortSignal.timeout(8000),
  });
  const body = await response.json().catch(() => ({}));
  if (!response.ok || !body.ok) throw new Error(body.error ?? `更新项目父目录失败：HTTP ${response.status}`);
}

/** Asks a live Studio to switch to `dir` in place (never restarts it). */
async function switchStudioProject(url, dir, projectsRoot) {
  const response = await fetch(new URL('/project', url), {
    method: 'POST',
    headers: { 'content-type': 'application/json' },
    // `fromCli` marks a directory the user named on the command line. Those are
    // allowed to live outside the configured projectsRoot (which only bounds
    // what the Studio's project picker scans); a page switch stays bounded.
    body: JSON.stringify({ dir, projectsRoot, fromCli: true }),
    signal: AbortSignal.timeout(8000),
  });
  const body = await response.json().catch(() => ({}));
  if (!response.ok || !body.ok) throw new Error(body.error ?? `切换项目失败：HTTP ${response.status}`);
}

/**
 * Refreshes a live Studio through the same CDP path as `ticktoon reload`.
 * A project switch fully reloads the page (rebuilding the picker); the same
 * project updates the film in place and keeps the playback position.
 */
async function refreshStudioPage(dir, reload = false) {
  let session = null;
  try {
    session = await openSession({
      ...(dir ? { project: dir } : { emptyWorkbench: true }),
      reuseWorkbench: true,
      attachOnly: true,
      ...(reload ? { reloadWorkbench: true } : {}),
    });
    return { ok: true };
  } catch (error) {
    return { ok: false, error: error instanceof Error ? error.message : String(error) };
  } finally {
    await session?.close().catch(() => undefined);
  }
}

/**
 * Owns the loopback server for the project editor. There is no file watcher:
 * edits are picked up by an explicit reload or by the next shot/render compile.
 */
async function runWorkbench(dir, options, label) {
  // One Studio is shared by all projects. readWorkbenchState() proves liveness
  // by fetching the URL, so a stale pid cannot hijack this command. If it is
  // showing another project, switch in place instead of starting a second one
  // or stopping the existing process.
  const existing = await readWorkbenchState();
  const projectsRoot = options.projectsRoot ?? await resolveProjectsRoot(dir);
  if (existing) {
    const rootChanged = Boolean(options.projectsRoot);
    // A no-arg call just wants a Studio: reuse whatever project it shows.
    if (dir && path.resolve(existing.dir) !== path.resolve(dir)) {
      await switchStudioProject(existing.url, dir, projectsRoot);
      const state = await readWorkbenchFile();
      if (state) await writeWorkbenchState({ ...state, dir });
      const refreshed = await refreshStudioPage(dir, true);
      process.stdout.write(`工作台已在运行  ${existing.url}  已切换到项目 ${path.basename(dir)}${refreshed.ok ? ' 并刷新页面' : ''}\n`);
      if (!refreshed.ok) process.stdout.write(`  未找到 Ticktoon 管理的标签页，服务已切换；请在已打开的 ${existing.url} 页面手动刷新（${refreshed.error}）\n`);
    } else if (dir) {
      // Same project: an explicit projects-root still refreshes the picker root.
      if (rootChanged) await switchStudioProject(existing.url, dir, projectsRoot);
      const refreshed = await refreshStudioPage(dir, rootChanged);
      process.stdout.write(`工作台已在运行  ${existing.url}  当前项目 ${path.basename(existing.dir)}${refreshed.ok ? '  已刷新页面' : ''}\n`);
      if (!refreshed.ok) process.stdout.write(`  未找到 Ticktoon 管理的标签页，服务保持不变；请在已打开的 ${existing.url} 页面手动刷新（${refreshed.error}）\n`);
    } else if (rootChanged) {
      await updateStudioProjectsRoot(existing.url, projectsRoot);
      const refreshed = await refreshStudioPage(null, true);
      process.stdout.write(`工作台已在运行  ${existing.url}  项目父目录已更新为 ${projectsRoot}${refreshed.ok ? ' 并刷新页面' : ''}\n`);
      if (!refreshed.ok) process.stdout.write(`  未找到 Ticktoon 管理的标签页，请在已打开的 ${existing.url} 页面手动刷新（${refreshed.error}）\n`);
    } else {
      const what = existing.dir ? `当前项目 ${path.basename(existing.dir)}` : '尚未选择项目，请在页面下拉框中选择';
      process.stdout.write(`工作台已在运行  ${existing.url}  ${what}\n  复用现有服务，未启动新实例\n`);
    }
    return;
  }
  const headless = options.noOpen === true;
  const session = await openSession({
    ...(dir ? { project: dir } : {}),
    reuseWorkbench: false,
    tolerateStartupError: true,
    preferredPort: WORKBENCH_PORT,
    projectsRoot,
    emptyWorkbench: !dir,
    onSwitchProject: async (nextDir) => {
      const current = await readWorkbenchFile();
      if (current) await writeWorkbenchState({ ...current, dir: nextDir });
    },
    ...(options.outDir ? { outDir: options.outDir } : {}),
    ...(headless ? { headless: true } : {}),
  });
  const state = {
    url: session.url,
    dir: dir ?? '',
    pid: process.pid,
    startedAt: new Date().toISOString(),
    headless,
    ...(headless ? { browserPort: session.browser.port, browserProfile: session.browser.profileDir } : {}),
  };
  await writeWorkbenchState(state);
  process.stdout.write(`${label}已打开  ${session.url}\n`);
  if (headless) {
    process.stdout.write('  无头模式：未弹出浏览器窗口；请自行在浏览器中打开上面的地址\n');
  }
  if (session.awaitingProject) {
    process.stdout.write('  尚未选择项目：请在页面顶栏下拉框中选择一个项目\n');
  } else if (session.film) {
    process.stdout.write(`  film  ${session.film.width}×${session.film.height} · ${session.film.fps} fps · ${session.film.duration.toFixed(2)}s\n`);
  } else if (session.initialError) {
    const first = session.initialError.split('\n')[0];
    process.stdout.write(`  初始编译失败：${first}\n  诊断见工作台；修复后运行 npx ticktoon reload\n`);
  }
  process.stdout.write('  代码改完后运行 npx ticktoon reload；shot/render 会自动重新编译。Ctrl+C 停止服务（浏览器保留）\n');

  await new Promise((resolve) => {
    const stop = () => resolve();
    process.once('SIGINT', stop);
    process.once('SIGTERM', stop);
  });
  await clearWorkbenchState(process.pid);
  await session.close();
}

/** Starts the normal foreground workbench as a detached child and waits until its URL is live. */
async function detachWorkbench(dir, options = {}) {
  const existing = await readWorkbenchState();
  const projectsRoot = options.projectsRoot ?? await resolveProjectsRoot(dir);
  if (existing) {
    // An empty Studio has no project yet (`dir` is the empty string, which
    // path.resolve() would read as the current directory), so it always takes
    // the switch branch instead of looking like "already showing this one".
    const showing = existing.dir ? path.resolve(existing.dir) : null;
    if (dir && showing !== path.resolve(dir)) {
      await switchStudioProject(existing.url, dir, projectsRoot);
      const state = await readWorkbenchFile();
      if (state) await writeWorkbenchState({ ...state, dir });
      const refreshed = await refreshStudioPage(dir, true);
      if (!options.silent) {
        process.stdout.write(`工作台已在运行  ${existing.url}  已切换到项目 ${path.basename(dir)}${refreshed.ok ? ' 并刷新页面' : ''}\n`);
        if (!refreshed.ok) process.stdout.write(`  未找到 Ticktoon 管理的标签页，服务已切换；请在已打开的 ${existing.url} 页面手动刷新（${refreshed.error}）\n`);
      }
    } else if (dir) {
      if (options.projectsRoot) await switchStudioProject(existing.url, dir, projectsRoot);
      const refreshed = await refreshStudioPage(dir, Boolean(options.projectsRoot));
      if (!options.silent) {
        process.stdout.write(`工作台已在运行  ${existing.url}${refreshed.ok ? '  已刷新页面' : ''}\n  pid ${existing.pid}\n`);
        if (!refreshed.ok) process.stdout.write(`  未找到 Ticktoon 管理的标签页，服务保持不变；请在已打开的 ${existing.url} 页面手动刷新（${refreshed.error}）\n`);
      }
    } else if (options.projectsRoot) {
      await updateStudioProjectsRoot(existing.url, projectsRoot);
      const refreshed = await refreshStudioPage(null, true);
      if (!options.silent) {
        process.stdout.write(`工作台已在运行  ${existing.url}  项目父目录已更新为 ${projectsRoot}${refreshed.ok ? ' 并刷新页面' : ''}\n  pid ${existing.pid}\n`);
        if (!refreshed.ok) process.stdout.write(`  未找到 Ticktoon 管理的标签页，请在已打开的 ${existing.url} 页面手动刷新（${refreshed.error}）\n`);
      }
    } else {
      if (!options.silent) process.stdout.write(`工作台已在运行  ${existing.url}\n  pid ${existing.pid}\n`);
    }
    return readWorkbenchFile();
  }

  // Without a project, the detached child starts an empty Studio and scans
  // projectsRoot (config, else the current directory) for the picker.
  const spawnDir = dir ?? process.cwd();
  const stateDir = path.join(spawnDir, '.ticktoon');
  await mkdir(stateDir, { recursive: true });
  const logPath = path.join(stateDir, 'workbench.log');
  const log = await open(logPath, 'a');
  const spawnArg = dir ? '.' : options.projectsRoot;
  const args = [fileURLToPath(import.meta.url), 'workbench', ...(spawnArg ? [spawnArg] : [])];
  if (options.outDir) args.push('--out', options.outDir);
  if (options.noOpen === true) args.push('--no-open');

  let spawnError = null;
  const child = spawn(process.execPath, args, {
    cwd: spawnDir,
    detached: true,
    windowsHide: true,
    stdio: ['ignore', log.fd, log.fd],
  });
  child.on('error', (error) => { spawnError = error; });
  await log.close().catch(() => undefined);
  child.unref();

  const deadline = Date.now() + 90000;
  while (Date.now() < deadline) {
    await new Promise((resolve) => setTimeout(resolve, 250));
    if (spawnError) throw spawnError;
    const state = await readWorkbenchState();
    if (state) {
      if (!options.silent) {
        process.stdout.write(`工作台已启动  ${state.url}\n  pid ${state.pid}\n  日志 ${logPath}\n  停止 npx ticktoon close（任意目录）\n`);
      }
      return state;
    }
    if (child.exitCode !== null) {
      throw new Error(`workbench 启动失败（退出码 ${child.exitCode}）\n日志：${logPath}`);
    }
  }
  throw new Error(`workbench 尚未就绪；可查看日志 ${logPath}`);
}

/** Stops the single global Studio. Returns true when a live pid was signalled. */
async function stopWorkbench() {
  const state = await readWorkbenchFile();
  if (!state) return false;
  const pid = Number.isInteger(state.pid) ? state.pid : null;
  const browserPort = Number.isInteger(state.browserPort) ? state.browserPort : null;
  const browserProfile = typeof state.browserProfile === 'string' ? state.browserProfile : undefined;
  await clearWorkbenchState(pid ?? undefined);
  let signalled = false;
  if (pid && pid !== process.pid) {
    try {
      process.kill(pid, 'SIGTERM');
      signalled = true;
    } catch (error) {
      if (!(error && typeof error === 'object' && 'code' in error && error.code === 'ESRCH')) throw error;
    }
  }
  if (browserPort) await closeDetachedHeadlessBrowser(browserPort, browserProfile);
  return signalled;
}

async function main() {
  const argv = process.argv.slice(2);
  if (argv.includes('--help') || argv.includes('-h')) {
    printUsage();
    return;
  }
  const { rawCommand, rest } = splitCommand(argv);
  if (!rawCommand) {
    printUsage();
    return;
  }
  // The first positional token is a known command, or the name of a new project.
  let command = 'init';
  let implicitProject = null;
  if (rawCommand) {
    if (KNOWN_COMMANDS.has(rawCommand)) command = rawCommand;
    else implicitProject = rawCommand;
  }
  const { flags, positional } = parseArgs(rest);
  if (flags.project === true) throw new Error('--project 需要一个目录');
  if (flags.template === true) throw new Error('--template 需要名称：starter 或 intro');
  if (typeof flags.template === 'string' && flags.template !== 'starter' && flags.template !== 'intro') {
    throw new Error(`未知项目模板：${flags.template}（可选 starter / intro）`);
  }
  const template = flags.template === 'intro' ? 'intro' : 'starter';
  const outDir = typeof flags.out === 'string' ? flags.out : undefined;

  switch (command) {
    case 'init': {
      if (implicitProject && positional[0]) {
        throw new Error('项目名只能写一个：npx ticktoon <项目名>');
      }
      if (rawCommand === 'init' && positional.length > 1) {
        throw new Error('用法：ticktoon init [目录]');
      }
      const flagTarget = rawCommand === 'init' && typeof flags.project === 'string' ? flags.project : null;
      if (flagTarget && (implicitProject || positional[0])) {
        throw new Error('项目目录只能指定一个：[目录] 或 --project');
      }
      const target = implicitProject ?? positional[0] ?? flagTarget;

      // `init` defaults to the current directory. The empty-directory guard
      // below still prevents scaffolding into an unrelated project.
      const dir = target ? path.resolve(process.cwd(), target) : process.cwd();

      const entries = await directoryEntries(dir);
      const projectExists = await isProjectDir(dir);
      if (entries && entries.length > 0 && !projectExists) {
        throw new Error(`目录非空，不能把项目混进去：${dir}\nfix: 指定一个空目录，或先清空当前目录`);
      }

      if (projectExists) {
        if (flags.force === true) {
          const result = await initProject(dir, { install: false, force: true, template });
          process.stdout.write(`ticktoon 项目已重置：${result.dir}\n`);
          printArchived(result);
          printAccessCard(result.dir, null);
        } else {
          // Idempotent refresh: writeOnce preserves authored files, while the
          // resource declaration, README and package script defaults are
          // regenerated.
          const result = await initProject(dir, { install: false, force: false, template });
          process.stdout.write(`ticktoon 项目已刷新：${dir}\n`);
          printArchived(result);
        }
      } else {
        await createProject(dir, flags, template);
      }

      if (flags.open === true) {
        await detachWorkbench(dir);
      }
      return;
    }

    case 'workbench': {
      if (positional.length > 1) throw new Error('用法：ticktoon workbench [目录]');
      if (flags['projects-root'] !== undefined) {
        throw new Error('workbench 不再支持 --projects-root；请在项目集合目录运行 npx ticktoon workbench .，或使用 config --projects-root 设置持久化父目录');
      }
      let dir;
      let dotProjectsRoot;
      if (positional[0] && typeof flags.project !== 'string') {
        const target = path.resolve(process.cwd(), positional[0]);
        if (await isProjectDir(target)) {
          dir = target;
        } else {
          const children = await findChildProjects(target);
          if (children.length) {
            dotProjectsRoot = target;
          } else if (positional[0] === '.') {
            throw new Error('当前目录既不是 ticktoon 项目，也没有包含任何 ticktoon 子项目');
          } else {
            dir = await currentProject(flags, positional[0]);
          }
        }
      } else {
        dir = await currentProject(flags, positional[0] ?? null);
      }
      // Probe only: report the live workbench for this project as JSON, without
      // starting or attaching to anything. readWorkbenchState() proves liveness
      // by fetching the URL, so a stale state file reports active:false.
      // headless=true means it was started by an agent via --no-open (no visible
      // window); headless=false is a user-opened Studio with a real window.
      if (flags.status === true) {
        const existing = await readWorkbenchState();
        process.stdout.write(`${JSON.stringify(existing ? {
          active: true,
          url: existing.url,
          dir: existing.dir,
          pid: existing.pid,
          headless: existing.headless,
        } : { active: false })}\n`);
        return;
      }
      // No project is fine here: the Studio opens empty and the user picks a
      // project from the top-bar dropdown. All other commands still need one.
      const noOpen = flags['no-open'] === true;
      const options = {
        ...(outDir ? { outDir } : {}),
        ...(noOpen ? { noOpen: true } : {}),
        ...(dotProjectsRoot ? { projectsRoot: dotProjectsRoot } : {}),
      };
      if (flags.detach === true) {
        await detachWorkbench(dir, options);
        return;
      }
      await runWorkbench(dir, options, '工作台');
      return;
    }

    case 'compile': {
      if (positional.length > 1) throw new Error('用法：ticktoon compile [目录] [--out=film.js]');
      if (flags.out === true) throw new Error('--out 需要输出文件路径');
      const dir = await currentProject(flags, positional[0] ?? null);
      if (!dir) throw missingProjectError();
      const payload = await buildFilmPayload(dir, 'http://127.0.0.1');
      if (payload.error) {
        process.stderr.write(`${payload.error}\n`);
        process.exitCode = 1;
        return;
      }
      const film = payload.film;
      if (!film) throw new Error('编译完成但没有返回 film');

      if (typeof flags.out === 'string') {
        const target = path.resolve(process.cwd(), flags.out);
        await mkdir(path.dirname(target), { recursive: true });
        let code = film.code;
        if (film.sourceMap) {
          const mapName = `${path.basename(target)}.map`;
          await writeFile(`${target}.map`, film.sourceMap, 'utf8');
          code += `\n//# sourceMappingURL=${mapName}\n`;
        }
        await writeFile(target, code, 'utf8');
        process.stdout.write(`${target}  ${(film.code.length / 1024).toFixed(1)} KB\n`);
      } else {
        process.stdout.write(`编译通过  ${film.width}×${film.height} · ${film.fps} fps · ${film.duration.toFixed(2)}s · ${(film.code.length / 1024).toFixed(1)} KB\n`);
      }
      return;
    }

    case 'bundle': {
      if (positional.length > 1) throw new Error('用法：ticktoon bundle [目录] --out=<目录>');
      if (typeof flags.out !== 'string' || !flags.out.trim()) throw new Error('bundle 需要 --out=<目录>，例如 --out site');
      const root = positional[0] ? path.resolve(process.cwd(), positional[0]) : process.cwd();
      const result = await bundleProjects(root, path.resolve(process.cwd(), flags.out));
      for (const project of result.projects) {
        process.stdout.write(`已打包  ${project.name}  ${project.width}×${project.height} · ${project.fps} fps · ${project.duration.toFixed(2)}s\n`);
      }
      for (const failure of result.errors) process.stderr.write(`打包失败  ${failure.name}\n${failure.error}\n`);
      process.stdout.write(`Bundle 目录  ${result.out}\n项目索引  ${path.join(result.out, 'projects.json')}\n`);
      if (result.errors.length) process.exitCode = 1;
      return;
    }

    case 'shot': {
      const times = parseTimes(positional);
      const format = flags.png === true ? 'png' : 'jpeg';
      const dir = await currentProject(flags);
      if (!dir && !urlOf(flags)) throw missingProjectError();
      const session = await openSession({ reuseWorkbench: false, headless: true, ...(dir ? { project: dir } : {}), ...(urlOf(flags) ? { url: urlOf(flags) } : {}), ...(outDir ? { outDir } : {}) });
      try {
        const shots = await session.capture(times, undefined, format);
        for (const shot of shots) {
          process.stdout.write(`${shot.time.toFixed(3)}s  ${shot.path}  ${shot.width}x${shot.height}  ${formatBytes(shot.bytes)}  ${shot.pageMs}ms\n`);
        }
      } finally {
        await session.close();
      }
      return;
    }

    case 'sheet': {
      const columns = typeof flags.columns === 'string' ? Number(flags.columns) : undefined;
      const dir = await currentProject(flags);
      let times;
      if (flags.evenly !== undefined) {
        if (flags.evenly === true) throw new Error('--evenly 需要一个正整数，例如 --evenly=5');
        if (positional.length) throw new Error('--evenly 不能和手写时间点同时使用');
        if (!dir) throw new Error('--evenly 需要项目配置来读取 duration；请在项目内运行或指定 --project');
        const config = await readProjectConfig(dir);
        times = evenlyTimes(config, Number(flags.evenly));
      } else {
        times = parseTimes(positional);
      }
      if (!dir && !urlOf(flags)) throw missingProjectError();
      const session = await openSession({ reuseWorkbench: false, headless: true, ...(dir ? { project: dir } : {}), ...(urlOf(flags) ? { url: urlOf(flags) } : {}), ...(outDir ? { outDir } : {}) });
      try {
        const sheet = await session.sheet(times, { ...(columns && Number.isFinite(columns) ? { columns } : {}), ...(outDir ? { outDir } : {}) });
        process.stdout.write(`${sheet.path}  ${sheet.width}x${sheet.height}  ${formatBytes(sheet.bytes)}  ${sheet.pageMs}ms  ${sheet.times.length} 帧\n`);
      } finally {
        await session.close();
      }
      return;
    }

    case 'render': {
      const target = typeof flags.out === 'string' ? flags.out : undefined;
      if (flags.bitrate !== undefined && flags.quantizer !== undefined) {
        throw new Error('--bitrate 和 --quantizer 只能二选一');
      }
      const bitrate = flags.bitrate !== undefined ? parseBitrate(flags.bitrate) : undefined;
      const quantizer = flags.quantizer !== undefined ? parseQuantizer(flags.quantizer) : undefined;
      const dir = await currentProject(flags);
      if (!dir && !urlOf(flags)) throw missingProjectError();
      const session = await openSession({ reuseWorkbench: false, headless: true, ...(dir ? { project: dir } : {}), ...(urlOf(flags) ? { url: urlOf(flags) } : {}) });
      try {
        const result = await session.exportVideo({
          ...(target ? { path: target } : {}),
          ...(bitrate !== undefined ? { bitrate } : {}),
          ...(quantizer !== undefined ? { quantizer } : {}),
          onProgress: (progress, phase) => {
            // Only redraw on a terminal; piping to a file should stay readable.
            if (process.stdout.isTTY) process.stdout.write(`\r${phase} ${Math.round(progress * 100)}%   `);
          },
        });
        const quality = quantizer !== undefined ? `  quantizer=${quantizer}` : bitrate !== undefined ? `  bitrate=${bitrate}` : '';
        process.stdout.write(`\r${result.path}  ${formatBytes(result.bytes)}  ${result.seconds}s${quality}\n`);
      } finally {
        await session.close();
      }
      return;
    }

    case 'open': {
      const info = await ensureBrowser({ ...(urlOf(flags) ? { url: urlOf(flags) } : {}) });
      process.stdout.write(`${info.reused ? '复用已有' : '已启动'}宿主浏览器\n`);
      process.stdout.write(`  端点  ${info.endpoint}\n  版本  ${info.version}\n  配置  ${info.profileDir}\n`);
      return;
    }

    case 'reload': {
      const dir = await currentProject(flags);
      const session = await openSession({ ...(dir ? { project: dir } : {}), ...(urlOf(flags) ? { url: urlOf(flags) } : {}), attachOnly: true });
      try {
        // For a project page, openSession already recompiles and swaps the film
        // in place, which is the explicit refresh the editor needs.
        if (!dir) await session.reload();
        process.stdout.write(dir ? '已重新编译并刷新工作台\n' : '页面已重新加载\n');
      } finally {
        await session.close();
      }
      return;
    }

    case 'feedback': {
      const dir = await currentProject(flags);
      if (!dir) throw missingProjectError();
      const action = positional[0] ?? null;
      const id = positional[1] ?? null;
      if (action === 'resolve' || action === 'dismiss') {
        if (!id) throw new Error(`用法：ticktoon feedback ${action} <id>`);
        await updateAnnotation(dir, id, { status: action === 'resolve' ? 'resolved' : 'dismissed' });
        process.stdout.write(`${action === 'resolve' ? '已解决' : '已忽略'}：${id}\n`);
        return;
      }
      if (action === 'delete') {
        if (!id) throw new Error('用法：ticktoon feedback delete <id>');
        const deleted = await deleteAnnotation(dir, id);
        process.stdout.write(deleted ? `已删除：${id}\n` : `找不到圈注：${id}\n`);
        return;
      }
      if (action === 'clear') {
        if (flags.resolved !== true) throw new Error('用法：ticktoon feedback clear --resolved');
        const count = await clearResolvedAnnotations(dir);
        process.stdout.write(`已清理 ${count} 条已解决圈注\n`);
        return;
      }
      if (action) throw new Error(`未知 feedback 操作：${action}`);

      const store = await readAnnotations(dir);
      const items = flags.all === true ? store.items : store.items.filter((item) => item.status === 'open');
      const enriched = items.map((item) => ({
        ...item,
        snapshotPath: path.join(dir, '.ticktoon', item.snapshot),
      }));
      if (flags.json === true) {
        process.stdout.write(`${JSON.stringify({ items: enriched }, null, 2)}\n`);
        return;
      }
      if (!items.length) {
        process.stdout.write('没有未处理圈注。\n');
        return;
      }
      for (const item of enriched) {
        process.stdout.write(`[${item.status}] ${item.id}  t=${item.time.toFixed(2)}s frame=${item.frame}\n`);
        if (item.text) process.stdout.write(`  ${item.text}\n`);
        process.stdout.write(`  截图 ${item.snapshotPath}\n`);
      }
      return;
    }

    case 'close': {
      const active = await readWorkbenchFile();
      const detached = active?.headless === true || Number.isInteger(active?.browserPort);
      const stopped = active ? await stopWorkbench() : false;
      if (stopped) process.stdout.write('workbench 进程已停止\n');
      // A --no-open Studio uses its own throwaway browser; never touch the
      // shared host browser window in that case.
      if (detached) return;
      const closed = await shutdownBrowser();
      process.stdout.write(closed ? '宿主浏览器已关闭\n' : '宿主浏览器本来就没运行\n');
      return;
    }

    case 'config': {
      const current = await readUserSettings();
      const requested = flags['projects-root'];
      if (requested === true) throw new Error('--projects-root 需要一个目录');
      if (requested !== undefined) {
        const value = String(requested).trim();
        if (!value) {
          await writeUserSettings({ projectsRoot: '' });
          process.stdout.write('项目父目录配置已清除（将回退到当前 Studio 项目的父目录）\n');
          return;
        }
        const next = await writeUserSettings({ projectsRoot: value });
        process.stdout.write(`项目父目录已设置为  ${next.projectsRoot}\n`);
        const { listProjects } = await import('../dist/host/index.js');
        const projects = await listProjects(next.projectsRoot);
        process.stdout.write(`  发现 ${projects.length} 个项目：${projects.map((p) => p.name).join('、') || '（无）'}\n`);
      } else {
        process.stdout.write(`项目父目录：${current.projectsRoot ?? '未设置（默认取当前 Studio 项目的父目录）'}\n`);
        process.stdout.write('设置：npx ticktoon config --projects-root <目录>\n');
      }
      return;
    }

    case 'help':
    case '--help':
    case '-h': {
      printUsage();
      return;
    }

    default: {
      process.stdout.write(`未知命令：${command}\n`);
      printUsage();
      process.exitCode = 1;
    }
  }
}

function urlOf(flags) {
  return typeof flags.url === 'string' ? flags.url : process.env.TICKTOON_URL;
}

main().catch((error) => {
  process.stderr.write(`ticktoon: ${error instanceof Error ? error.message : String(error)}\n`);
  process.exitCode = 1;
});
