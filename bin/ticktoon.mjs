#!/usr/bin/env node
/**
 * ticktoon CLI.
 *
 * `ticktoon` with no arguments is the entry point a person or an agent runs
 * once per project: it creates the film, the config and the agent contract, or
 * reports the state of an existing one. Everything after that is driven by the
 * verbs below, which the agent reads from `AGENTS.md` instead of remembering.
 */
import { watch } from 'node:fs';
import { readdir, stat } from 'node:fs/promises';
import path from 'node:path';
import process from 'node:process';
import { browserStatus, clearResolvedAnnotations, clearWorkbenchState, deleteAnnotation, ensureBrowser, findProject, initProject, openSession, readAnnotations, readProjectConfig, shutdownBrowser, updateAnnotation, writeWorkbenchState } from '../dist/host/index.js';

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
    if (next !== undefined && !next.startsWith('--')) {
      flags[body] = next;
      index += 1;
    } else {
      flags[body] = true;
    }
  }
  return { flags, positional };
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

function formatBytes(bytes) {
  return bytes >= 1048576 ? `${(bytes / 1048576).toFixed(2)} MB` : `${Math.round(bytes / 1024)} KB`;
}

function printUsage() {
  process.stdout.write([
    '用法：ticktoon [项目名] [命令]',
    '',
    '  <项目名>               新建独立项目文件夹并初始化',
    '  --here                 在当前空目录初始化（显式确认）',
    '  （不带参数）           在项目内报告状态；项目外提示指定项目名',
    '  init <目录> [--force]  显式初始化：目录须为空或已是 ticktoon 项目',
    '  workbench              打开工作台：播放、逐帧、seek，改源码自动重载',
    '  shot   <时间...>       截若干帧为 PNG，输出到 .ticktoon/shots',
    '  sheet  <时间...>       截若干帧并拼一张联系表（--columns=3）',
    '  render [--out=a.mp4]   渲染整片并写 MP4',
    '  feedback [--json]      列出未处理圈注；resolve/dismiss/delete <id>',
    '  status                 查看宿主浏览器状态',
    '  close                  关闭宿主浏览器',
    '  reap                   清理已失效的状态记录',
    '',
    '所有命令共用同一个宿主浏览器，只有第一次付冷启动成本。',
  ].join('\n') + '\n');
}

function printAccessCard(dir, film) {
  const lines = [
    '',
    `接入卡（${path.relative(process.cwd(), dir) || '.'}）`,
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
    '',
    '  npx tsc --noEmit                    类型自检，比 render 便宜得多',
    '  npx ticktoon shot 0.5 3 7.5         自查，出 PNG',
    '  npx ticktoon sheet 0 2 4 6 8 --columns 3',
    '  npx ticktoon render --out out/film.mp4',
    '  npx ticktoon workbench              给人看的工作台：播放、逐帧、seek',
  ];
  if (film) lines.push('', `  当前 film：${film.width}×${film.height} · ${film.fps} fps · ${film.duration.toFixed(2)}s`);
  process.stdout.write(lines.join('\n') + '\n');
}

const KNOWN_COMMANDS = new Set([
  'init', 'workbench', 'shot', 'sheet', 'render', 'export',
  'feedback', 'open', 'reload', 'status', 'close', 'reap', 'help', '--help', '-h',
]);

/** Project directory for the current working directory, if any. */
async function currentProject() {
  return findProject(process.cwd());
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

async function reportProject(dir) {
  process.stdout.write(`ticktoon 项目：${dir}\n`);
  let film = null;
  try {
    const config = await readProjectConfig(dir);
    film = { width: config.width, height: config.height, fps: config.fps, duration: config.duration };
  } catch {
    // The project is reporting status; a broken config is surfaced on the next render.
  }
  printAccessCard(dir, film);
}

async function createProject(dir, flags) {
  const result = await initProject(dir, {
    install: flags['no-install'] !== true,
    force: flags.force === true,
  });
  process.stdout.write(`ticktoon 项目已创建：${result.dir}\n`);
  if (result.created.length) process.stdout.write(`  新建  ${result.created.join('、')}\n`);
  if (result.kept.length) process.stdout.write(`  保留  ${result.kept.join('、')}（已存在，未覆盖）\n`);
  process.stdout.write(`  依赖  ${result.installed ? '已安装' : '未安装（运行 npm install，或加 --no-install 跳过）'}\n`);
  printAccessCard(result.dir, null);
}

/**
 * Opens the project page, keeps it alive, and reloads it when authoring inputs
 * change. Kept in one place so every command that opens the project page uses
 * the same watch rules.
 */
async function runWorkbench(dir, options, label) {
  const session = await openSession({ project: dir, reuseWorkbench: false, tolerateStartupError: true, ...options });
  await writeWorkbenchState(dir, { url: session.url, dir, pid: process.pid, startedAt: new Date().toISOString() });
  process.stdout.write(`${label}已打开  ${session.url}\n`);
  if (session.film) {
    process.stdout.write(`  film  ${session.film.width}×${session.film.height} · ${session.film.fps} fps · ${session.film.duration.toFixed(2)}s\n`);
  } else if (session.initialError) {
    const first = session.initialError.split('\n')[0];
    process.stdout.write(`  初始编译失败：${first}\n  诊断见工作台；修复后会重试\n`);
  }
  process.stdout.write('  改 film.ts / timeline.json / ticktoon.json / assets 会自动重载。Ctrl+C 退出（浏览器保留，下次直接复用）\n');

  let timer = null;
  const watcher = watch(dir, { recursive: true }, (_event, name) => {
    if (!name) return;
    const relative = String(name).split(path.sep).join('/');
    if (/^(node_modules|\.ticktoon|out|dist|build)(\/|$)/.test(relative)) return;
    const isSource = relative.endsWith('.ts') && !relative.toLowerCase().endsWith('.d.ts');
    const isConfig = relative === 'ticktoon.json';
    const isTimeline = relative === 'timeline.json';
    const isAsset = relative.startsWith('assets/');
    if (!isSource && !isConfig && !isTimeline && !isAsset) return;
    clearTimeout(timer);
    timer = setTimeout(() => {
      process.stdout.write(`重载中（${relative}）…\n`);
      session.updateFilm().then(
        (film) => {
          process.stdout.write(`已重载${film ? `  ${film.width}×${film.height} · ${film.duration.toFixed(2)}s` : ''}\n`);
        },
        (error) => process.stdout.write(`重载失败：${error instanceof Error ? error.message : String(error)}\n`),
      );
    }, 250);
  });

  await new Promise((resolve) => {
    const stop = () => {
      watcher.close();
      clearTimeout(timer);
      resolve();
    };
    process.once('SIGINT', stop);
    process.once('SIGTERM', stop);
  });
  await clearWorkbenchState(dir);
  session.close();
}

async function main() {
  const [, , rawCommand, ...rest] = process.argv;
  // A leading non-flag token is a known command, or the name of a new project.
  const isFlag = Boolean(rawCommand && rawCommand.startsWith('-'));
  const isHelp = rawCommand === '--help' || rawCommand === '-h';
  let command = isHelp ? 'help' : 'init';
  let implicitProject = null;
  if (!isHelp && rawCommand && !isFlag) {
    if (KNOWN_COMMANDS.has(rawCommand)) command = rawCommand;
    else implicitProject = rawCommand;
  }
  const { flags, positional } = parseArgs(
    isHelp ? [] : rawCommand && !isFlag ? rest : isFlag ? [rawCommand, ...rest] : rest,
  );
  const headless = flags.headless === true;
  const outDir = typeof flags.out === 'string' ? flags.out : undefined;

  switch (command) {
    case 'init': {
      const here = flags.here === true;
      if (implicitProject && (here || positional[0])) {
        throw new Error('项目名只能写一个：npx ticktoon <项目名>');
      }
      const target = implicitProject ?? positional[0] ?? null;
      if (target && here) throw new Error('不能同时指定项目名和 --here');

      let dir;
      if (target) {
        dir = path.resolve(process.cwd(), target);
      } else if (here) {
        dir = process.cwd();
      } else {
        const existing = await currentProject();
        if (existing) {
          await reportProject(existing);
          return;
        }
        throw new Error('请指定项目名：npx ticktoon <项目名>\n确认当前目录作为项目时，加 --here');
      }

      const entries = await directoryEntries(dir);
      const projectExists = await isProjectDir(dir);
      if (entries && entries.length > 0 && !projectExists) {
        throw new Error(`目录非空，不能把项目混进去：${dir}\nfix: 换一个项目名，或先把目录清空`);
      }

      if (projectExists) {
        if (flags.force === true) {
          const result = await initProject(dir, { install: false, force: true });
          process.stdout.write(`ticktoon 项目已重置：${result.dir}\n`);
          printAccessCard(result.dir, null);
        } else {
          await reportProject(dir);
        }
        return;
      }

      await createProject(dir, flags);
      return;
    }

    case 'workbench': {
      const dir = await currentProject();
      if (!dir) throw new Error('当前目录不是 ticktoon 项目。先运行 npx ticktoon <项目名>，或在空目录加 --here');
      await runWorkbench(dir, { headless, ...(outDir ? { outDir } : {}) }, '工作台');
      return;
    }

    case 'shot': {
      const times = parseTimes(positional);
      const dir = await currentProject();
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
      const times = parseTimes(positional);
      const columns = typeof flags.columns === 'string' ? Number(flags.columns) : undefined;
      const dir = await currentProject();
      const session = await openSession({ headless, ...(dir ? { project: dir } : {}), ...(urlOf(flags) ? { url: urlOf(flags) } : {}), ...(outDir ? { outDir } : {}) });
      try {
        const sheet = await session.sheet(times, { ...(columns && Number.isFinite(columns) ? { columns } : {}), ...(outDir ? { outDir } : {}) });
        process.stdout.write(`${sheet.path}  ${sheet.width}x${sheet.height}  ${formatBytes(sheet.bytes)}  ${sheet.pageMs}ms  ${sheet.times.length} 帧\n`);
      } finally {
        session.close();
      }
      return;
    }

    case 'render':
    case 'export': {
      const target = typeof flags.out === 'string' ? flags.out : undefined;
      const dir = await currentProject();
      if (!dir && !urlOf(flags)) throw new Error('当前目录不是 ticktoon 项目。先运行 npx ticktoon <项目名>，或在空目录加 --here');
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
      const dir = await currentProject();
      const session = await openSession({ headless, ...(dir ? { project: dir } : {}), ...(urlOf(flags) ? { url: urlOf(flags) } : {}) });
      try {
        await session.reload();
        process.stdout.write('页面已重新加载\n');
      } finally {
        session.close();
      }
      return;
    }

    case 'feedback': {
      const dir = await currentProject();
      if (!dir) throw new Error('当前目录不是 ticktoon 项目');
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

    case 'status': {
      const status = await browserStatus();
      if (status.running && status.state) {
        process.stdout.write(`运行中  ${status.endpoint}  ${status.version}\n配置文件  ${status.state.profileDir}\n启动于    ${status.state.startedAt}\n`);
      } else if (status.state) {
        process.stdout.write(`已有配置但实例未运行：${status.state.profileDir}\n下次截图会自动启动。\n`);
      } else {
        process.stdout.write('宿主浏览器未运行。执行 ticktoon workbench / shot 会自动启动。\n');
      }
      const dir = await currentProject();
      if (dir) process.stdout.write(`当前项目  ${dir}\n`);
      return;
    }

    case 'close': {
      const closed = await shutdownBrowser();
      process.stdout.write(closed ? '宿主浏览器已关闭\n' : '宿主浏览器本来就没运行\n');
      return;
    }

    case 'reap': {
      const status = await browserStatus();
      if (status.state && !status.running) {
        await shutdownBrowser();
        process.stdout.write('已清理失效记录\n');
      } else {
        process.stdout.write('没有需要清理的记录\n');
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
