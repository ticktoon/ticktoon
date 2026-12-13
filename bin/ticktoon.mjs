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
import path from 'node:path';
import process from 'node:process';
import { browserStatus, clearPreviewState, ensureBrowser, findProject, initProject, openSession, shutdownBrowser, writePreviewState } from '../dist/host/index.js';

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
    '用法：ticktoon [命令]',
    '',
    '  （不带命令）           初始化当前目录，或报告已有项目的状态',
    '  init [目录] [--force]  新建项目：film.ts / ticktoon.json / tsconfig.json / AGENTS.md',
    '  preview                打开预览窗口，改 film.ts 自动重载',
    '  shot   <时间...>       截若干帧为 PNG，输出到 .ticktoon/shots',
    '  sheet  <时间...>       截若干帧并拼一张联系表（--columns=3）',
    '  render [--out=a.mp4]   渲染整片并写 MP4',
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
    '  api.rng(id)                         确定性随机，返回 () => number',
    '  api.img(name)  api.data(name)  api.video(name, sourceTime)',
    '  api.canvas(w, h)                    离屏画布 { ctx, width, height, blit }',
    '  api.THREE  api.renderer  api.three(key, opts)  api.model(src, opts)',
    "  audio.sfx('pcm', { data, rate, gain, pan, loop, dur })",
    '',
    '  npx tsc --noEmit                    类型自检，比 render 便宜得多',
    '  npx ticktoon shot 0.5 3 7.5         自查，出 PNG',
    '  npx ticktoon sheet 0 2 4 6 8 --columns 3',
    '  npx ticktoon render --out out/film.mp4',
    '  npx ticktoon preview                给人看的窗口',
  ];
  if (film) lines.push('', `  当前 film：${film.width}×${film.height} · ${film.fps} fps · ${film.duration.toFixed(2)}s`);
  process.stdout.write(lines.join('\n') + '\n');
}

/** Project directory for the current working directory, if any. */
async function currentProject() {
  return findProject(process.cwd());
}

async function main() {
  const [, , rawCommand, ...rest] = process.argv;
  // `ticktoon --no-install` is a flag-only invocation of the default `init`;
  // only a leading non-flag token is a command.
  const isFlag = Boolean(rawCommand && rawCommand.startsWith('-'));
  const command = rawCommand && !isFlag ? rawCommand : 'init';
  const { flags, positional } = parseArgs(isFlag ? [rawCommand, ...rest] : rest);
  const headless = flags.headless === true;
  const outDir = typeof flags.out === 'string' ? flags.out : undefined;

  switch (command) {
    case 'init': {
      const target = positional[0] ?? '.';
      const result = await initProject(target, {
        install: flags['no-install'] !== true,
        force: flags.force === true,
      });
      process.stdout.write(`ticktoon 项目已就绪：${result.dir}\n`);
      if (result.created.length) process.stdout.write(`  新建  ${result.created.join('、')}\n`);
      if (result.kept.length) process.stdout.write(`  保留  ${result.kept.join('、')}（已存在，未覆盖）\n`);
      process.stdout.write(`  依赖  ${result.installed ? '已安装' : '未安装（运行 npm install，或加 --no-install 跳过）'}\n`);
      printAccessCard(result.dir, null);
      return;
    }

    case 'preview': {
      const dir = await currentProject();
      if (!dir) throw new Error('当前目录不是 ticktoon 项目。先运行 npx ticktoon init');
      const session = await openSession({ project: dir, headless, reusePreview: false, ...(outDir ? { outDir } : {}) });
      await writePreviewState(dir, { url: session.url, dir, pid: process.pid, startedAt: new Date().toISOString() });
      process.stdout.write(`预览已打开  ${session.url}\n`);
      if (session.film) {
        process.stdout.write(`  film  ${session.film.width}×${session.film.height} · ${session.film.fps} fps · ${session.film.duration.toFixed(2)}s\n`);
      }
      process.stdout.write('  改 film.ts 会自动重载。Ctrl+C 退出（浏览器保留，下次直接复用）\n');

      let timer = null;
      const watcher = watch(dir, { recursive: true }, (_event, name) => {
        if (!name) return;
        const relative = String(name).split(path.sep).join('/');
        if (/^(node_modules|\.ticktoon|out|dist)\//.test(relative)) return;
        if (!/\.(mjs|js|json)$/.test(relative)) return;
        clearTimeout(timer);
        timer = setTimeout(() => {
          process.stdout.write(`重载中（${relative}）…\n`);
          session
            .reload()
            .then(() => session.refreshFilm())
            .then(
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
      await clearPreviewState(dir);
      session.close();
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
      if (!dir && !urlOf(flags)) throw new Error('当前目录不是 ticktoon 项目。先运行 npx ticktoon init');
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

    case 'status': {
      const status = await browserStatus();
      if (status.running && status.state) {
        process.stdout.write(`运行中  ${status.endpoint}  ${status.version}\n配置文件  ${status.state.profileDir}\n启动于    ${status.state.startedAt}\n`);
      } else if (status.state) {
        process.stdout.write(`已有配置但实例未运行：${status.state.profileDir}\n下次截图会自动启动。\n`);
      } else {
        process.stdout.write('宿主浏览器未运行。执行 ticktoon preview / shot 会自动启动。\n');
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
