#!/usr/bin/env node
/**
 * ticktoon CLI: one host browser, reused for every shot.
 *
 *   ticktoon open [--url=...] [--headless]
 *   ticktoon shot 1.2 4.6 9.0 [--url=...] [--out=dir]
 *   ticktoon sheet 0 3 6 9 [--columns=3] [--out=dir]
 *   ticktoon reload
 *   ticktoon status
 *   ticktoon close
 *   ticktoon reap
 */
import process from 'node:process';
import { browserStatus, ensureBrowser, openSession, shutdownBrowser } from '../dist/host/index.js';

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
    '用法：ticktoon <命令> [参数]',
    '',
    '  open   [--url=...] [--headless]        打开或复用宿主浏览器',
    '  shot   <时间...> [--url=...] [--out=]  截若干帧为 PNG',
    '  sheet  <时间...> [--columns=] [--out=] 截若干帧并拼一张联系表',
    '  export [--out=file.mp4]                在页面里渲染整片，直接写 MP4',
    '  reload [--url=...]                     让页面重新加载影片代码',
    '  status                                 查看宿主浏览器状态',
    '  close                                  关闭宿主浏览器',
    '  reap                                   清理已失效的状态记录',
    '',
    '所有命令共享同一个 Chrome 实例，只有第一次会付冷启动成本。',
  ].join('\n') + '\n');
}

async function main() {
  const [, , command = 'status', ...rest] = process.argv;
  const { flags, positional } = parseArgs(rest);
  const url = typeof flags.url === 'string' ? flags.url : process.env.TICKTOON_URL;
  const outDir = typeof flags.out === 'string' ? flags.out : undefined;
  const headless = flags.headless === true;
  const sessionOptions = { headless, ...(url ? { url } : {}), ...(outDir ? { outDir } : {}) };

  switch (command) {
    case 'open': {
      const info = await ensureBrowser({ headless, ...(url ? { url } : {}) });
      process.stdout.write(`${info.reused ? '复用已有' : '已启动'}宿主浏览器\n`);
      process.stdout.write(`  端点  ${info.endpoint}\n  版本  ${info.version}\n  模式  ${info.mode}\n  配置  ${info.profileDir}\n`);
      return;
    }
    case 'shot': {
      const times = parseTimes(positional);
      const session = await openSession(sessionOptions);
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
      const session = await openSession(sessionOptions);
      try {
        const sheet = await session.sheet(times, { ...(columns && Number.isFinite(columns) ? { columns } : {}), ...(outDir ? { outDir } : {}) });
        process.stdout.write(`${sheet.path}  ${sheet.width}x${sheet.height}  ${formatBytes(sheet.bytes)}  ${sheet.pageMs}ms  ${sheet.times.length} 帧\n`);
      } finally {
        session.close();
      }
      return;
    }
    case 'export': {
      const target = typeof flags.out === 'string' ? flags.out : undefined;
      const session = await openSession(sessionOptions);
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
    case 'reload': {
      const session = await openSession(sessionOptions);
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
        process.stdout.write(`已有配置但实例未运行：${status.state.profileDir}\n下次 shot 会自动启动。\n`);
      } else {
        process.stdout.write('宿主浏览器未运行。执行 ticktoon open 或直接 shot 会自动启动。\n');
      }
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
      printUsage();
      process.exitCode = 1;
    }
  }
}

main().catch((error) => {
  process.stderr.write(`ticktoon: ${error instanceof Error ? error.message : String(error)}\n`);
  process.exitCode = 1;
});
