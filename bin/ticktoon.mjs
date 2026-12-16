#!/usr/bin/env node
/**
 * ticktoon CLI.
 *
 * `ticktoon <name>` creates a project; `ticktoon init` initializes the current
 * directory. The workbench is the project editor in the shared host browser,
 * not a file watcher: after editing, explicitly reload or run shot/render.
 */
import { spawn } from 'node:child_process';
import { mkdir, open, readdir, readFile, stat, writeFile } from 'node:fs/promises';
import path from 'node:path';
import process from 'node:process';
import { fileURLToPath } from 'node:url';
import { browserStatus, buildFilmPayload, clearActiveWorkbench, clearResolvedAnnotations, clearWorkbenchState, deleteAnnotation, ensureBrowser, findProject, initProject, openSession, readAnnotations, readProjectConfig, readWorkbenchState, setActiveWorkbench, shutdownBrowser, updateAnnotation, writeWorkbenchState } from '../dist/host/index.js';

const VALUE_FLAGS = new Set(['out', 'columns', 'url', 'project', 'evenly', 'template']);
const BOOLEAN_FLAGS = new Set(['headless', 'json', 'all', 'resolved', 'force', 'no-install', 'detach', 'open']);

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

function evenlyTimes(config, count) {
  if (!Number.isInteger(count) || count < 1) throw new Error('--evenly 需要一个正整数，例如 --evenly=5');
  const last = Math.max(0, config.duration - 1 / config.fps);
  if (count === 1) return [0];
  return Array.from({ length: count }, (_, index) => Number((last * index / (count - 1)).toFixed(3)));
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
    '  workbench [目录] [--detach]  打开项目编辑器；--detach 后台启动并返回 URL',
    '  reload                 重新编译并刷新当前工作台页面',
    '  compile [目录]         多文件合成编译与资源检查，不启动浏览器（--out 输出 JS）',
    '  shot   <时间...>       截若干帧为 PNG，输出到 .ticktoon/shots',
    '  sheet  [时间...]       联系表；--evenly=5 按片长均匀取帧，--columns=3',
    '  render [--out=a.mp4]   渲染整片并写 MP4',
    '  feedback [--json]      列出未处理圈注；resolve/dismiss/delete <id>',
    '  close                  停止当前 workbench 并关闭宿主浏览器，同时清理失效状态',
    '',
    '  --project <目录>       指定项目根目录；shot/sheet/render/feedback 等可用',
    '  未指定目录时，先从当前目录向上查找，否则使用当前打开的工作台项目',
    '',
    '同一时刻只有一个 active 项目；切换 workbench 项目会停止旧的编辑器服务。',
    '代码修改后运行 reload；shot/render 会自动重新编译。首次 shot/sheet 会自动预热 workbench。',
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
    '  npx ticktoon shot 0.5 3 7.5         自查，出 PNG',
    '  npx ticktoon sheet --evenly 5 --columns 3',
    '  npx ticktoon render --out out/film.mp4',
    '  npx ticktoon reload                改完代码后主动刷新编辑器',
    '  npx ticktoon workbench             打开编辑器（首次 shot/sheet 也会自动预热）',
  ];
  if (film) lines.push('', `  当前 film：${film.width}×${film.height} · ${film.fps} fps · ${film.duration.toFixed(2)}s`);
  process.stdout.write(lines.join('\n') + '\n');
}

const KNOWN_COMMANDS = new Set([
  'init', 'workbench', 'compile', 'shot', 'sheet', 'render',
  'feedback', 'open', 'reload', 'close', 'help', '--help', '-h',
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
  const status = await browserStatus();
  const active = status.state?.activeDir;
  return active && await isProjectDir(active) ? active : null;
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

async function createProject(dir, flags, template) {
  const result = await initProject(dir, {
    install: flags['no-install'] !== true,
    force: flags.force === true,
    template,
  });
  process.stdout.write(`ticktoon 项目已创建：${result.dir}\n`);
  if (result.created.length) process.stdout.write(`  新建  ${result.created.join('、')}\n`);
  if (result.kept.length) process.stdout.write(`  保留  ${result.kept.join('、')}（已存在，未覆盖）\n`);
  process.stdout.write(`  依赖  ${result.installed ? '已安装' : '未安装（运行 npm install，或加 --no-install 跳过）'}\n`);
  printAccessCard(result.dir, null);
}

/** Stops the previous project editor before the shared page switches projects. */
async function switchActiveProject(dir) {
  const status = await browserStatus();
  const previous = status.state;
  if (previous?.activeDir && path.resolve(previous.activeDir) !== path.resolve(dir)) {
    process.stdout.write(`切换项目：停止上一个 workbench（${previous.activeDir}）\n`);
    await stopWorkbench(previous.activeDir, previous.activePid ?? null);
  }
}

/**
 * Owns the loopback server for the project editor. There is no file watcher:
 * edits are picked up by an explicit reload or by the next shot/render compile.
 */
async function runWorkbench(dir, options, label) {
  await switchActiveProject(dir);
  const session = await openSession({ project: dir, reuseWorkbench: false, tolerateStartupError: true, ...options });
  const state = { url: session.url, dir, pid: process.pid, startedAt: new Date().toISOString() };
  await writeWorkbenchState(dir, state);
  await setActiveWorkbench({ dir, pid: process.pid });
  process.stdout.write(`${label}已打开  ${session.url}\n`);
  if (session.film) {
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
  await clearWorkbenchState(dir);
  await clearActiveWorkbench(process.pid, dir);
  session.close();
}

/** Starts the normal foreground workbench as a detached child and waits until its URL is live. */
async function detachWorkbench(dir, options = {}) {
  const existing = await readWorkbenchState(dir);
  if (existing) {
    if (!options.silent) process.stdout.write(`工作台已在运行  ${existing.url}\n  pid ${existing.pid}\n`);
    return existing;
  }

  const stateDir = path.join(dir, '.ticktoon');
  await mkdir(stateDir, { recursive: true });
  const logPath = path.join(stateDir, 'workbench.log');
  const log = await open(logPath, 'a');
  const args = [fileURLToPath(import.meta.url), 'workbench', '.'];
  if (options.headless) args.push('--headless');
  if (options.outDir) args.push('--out', options.outDir);

  let spawnError = null;
  const child = spawn(process.execPath, args, {
    cwd: dir,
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
    const state = await readWorkbenchState(dir);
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

/**
 * Captures are iterative: on the first shot/sheet, leave a warm workbench behind
 * so the next command reuses its HTTP server and compiled page instead of
 * navigating and rebuilding again. Render only reuses an existing one.
 */
async function ensureWorkbenchForCaptures(dir, options) {
  if (await readWorkbenchState(dir)) return;
  const state = await detachWorkbench(dir, { ...options, silent: true });
  process.stdout.write(`首次截图已启动常驻工作台（pid ${state.pid}），后续 shot/render 将复用；npx ticktoon close 停止\n`);
}

async function workbenchPid(dir) {
  try {
    const state = JSON.parse(await readFile(path.join(dir, '.ticktoon', 'workbench.json'), 'utf8'));
    return Number.isInteger(state.pid) ? state.pid : null;
  } catch {
    return null;
  }
}

/** Returns true when a live pid was signalled. The state files are cleared either way. */
async function stopWorkbench(dir, fallbackPid = null) {
  const pid = (await workbenchPid(dir)) ?? fallbackPid;
  await clearWorkbenchState(dir);
  await clearActiveWorkbench(pid ?? undefined, dir);
  if (!pid || pid === process.pid) return false;
  try {
    process.kill(pid, 'SIGTERM');
    return true;
  } catch (error) {
    if (error && typeof error === 'object' && 'code' in error && error.code === 'ESRCH') return false;
    throw error;
  }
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
  // Undefined means "reuse the current browser mode"; only an explicit
  // --headless forces a mode check or a new headless launch.
  const headless = flags.headless === true ? true : undefined;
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
          printAccessCard(result.dir, null);
        } else {
          // Idempotent refresh: writeOnce preserves authored files, while the
          // resource declaration and package script defaults are regenerated.
          await initProject(dir, { install: false, force: false, template });
          process.stdout.write(`ticktoon 项目已刷新：${dir}\n`);
        }
      } else {
        await createProject(dir, flags, template);
      }

      if (flags.open === true) {
        await detachWorkbench(dir, { headless });
      }
      return;
    }

    case 'workbench': {
      if (positional.length > 1) throw new Error('用法：ticktoon workbench [目录]');
      const dir = await currentProject(flags, positional[0] ?? null);
      if (!dir) throw missingProjectError();
      if (flags.detach === true) {
        await detachWorkbench(dir, { headless, ...(outDir ? { outDir } : {}) });
        return;
      }
      await runWorkbench(dir, { headless, ...(outDir ? { outDir } : {}) }, '工作台');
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

    case 'shot': {
      const times = parseTimes(positional);
      const dir = await currentProject(flags);
      if (!dir && !urlOf(flags)) throw missingProjectError();
      if (dir) await ensureWorkbenchForCaptures(dir, { headless });
      const session = await openSession({ headless, ...(dir ? { project: dir } : {}), ...(urlOf(flags) ? { url: urlOf(flags) } : {}), ...(outDir ? { outDir } : {}) });
      try {
        const shots = await session.capture(times);
        for (const shot of shots) {
          process.stdout.write(`${shot.time.toFixed(3)}s  ${shot.path}  ${shot.width}x${shot.height}  ${formatBytes(shot.bytes)}  ${shot.pageMs}ms\n`);
        }
      } finally {
        session.close();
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
      if (dir) await ensureWorkbenchForCaptures(dir, { headless });
      const session = await openSession({ headless, ...(dir ? { project: dir } : {}), ...(urlOf(flags) ? { url: urlOf(flags) } : {}), ...(outDir ? { outDir } : {}) });
      try {
        const sheet = await session.sheet(times, { ...(columns && Number.isFinite(columns) ? { columns } : {}), ...(outDir ? { outDir } : {}) });
        process.stdout.write(`${sheet.path}  ${sheet.width}x${sheet.height}  ${formatBytes(sheet.bytes)}  ${sheet.pageMs}ms  ${sheet.times.length} 帧\n`);
      } finally {
        session.close();
      }
      return;
    }

    case 'render': {
      const target = typeof flags.out === 'string' ? flags.out : undefined;
      const dir = await currentProject(flags);
      if (!dir && !urlOf(flags)) throw missingProjectError();
      const session = await openSession({ headless, ...(dir ? { project: dir } : {}), ...(urlOf(flags) ? { url: urlOf(flags) } : {}) });
      try {
        const result = await session.exportVideo({
          ...(target ? { path: target } : {}),
          onProgress: (progress, phase) => {
            // Only redraw on a terminal; piping to a file should stay readable.
            if (process.stdout.isTTY) process.stdout.write(`\r${phase} ${Math.round(progress * 100)}%   `);
          },
        });
        process.stdout.write(`\r${result.path}  ${formatBytes(result.bytes)}  ${result.seconds}s\n`);
      } finally {
        session.close();
      }
      return;
    }

    case 'open': {
      const info = await ensureBrowser({ headless, ...(urlOf(flags) ? { url: urlOf(flags) } : {}) });
      process.stdout.write(`${info.reused ? '复用已有' : '已启动'}宿主浏览器\n`);
      process.stdout.write(`  端点  ${info.endpoint}\n  版本  ${info.version}\n  模式  ${info.mode}\n  配置  ${info.profileDir}\n`);
      return;
    }

    case 'reload': {
      const dir = await currentProject(flags);
      const session = await openSession({ headless, ...(dir ? { project: dir } : {}), ...(urlOf(flags) ? { url: urlOf(flags) } : {}) });
      try {
        // For a project page, openSession already recompiles and swaps the film
        // in place, which is the explicit refresh the editor needs.
        if (!dir) await session.reload();
        process.stdout.write(dir ? '已重新编译并刷新工作台\n' : '页面已重新加载\n');
      } finally {
        session.close();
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
      const status = await browserStatus();
      const active = status.state;
      let stopped = false;
      if (active?.activeDir) {
        stopped = await stopWorkbench(active.activeDir, active.activePid ?? null);
      } else {
        const dir = await currentProject(flags).catch(() => null);
        if (dir) stopped = await stopWorkbench(dir);
      }
      if (stopped) process.stdout.write('workbench 进程已停止\n');
      const closed = await shutdownBrowser();
      process.stdout.write(closed ? '宿主浏览器已关闭\n' : '宿主浏览器本来就没运行\n');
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
