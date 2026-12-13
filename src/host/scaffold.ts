/**
 * Turns an empty directory into a ticktoon project.
 *
 * The value here is not saving keystrokes: `AGENTS.md` is the contract an agent
 * reads before writing a single line of film code, and the two project files are
 * the whole authoring surface. `init` is idempotent — running it twice must never
 * overwrite a film that someone already wrote.
 */
import { spawn } from 'node:child_process';
import { access, mkdir, readFile, writeFile } from 'node:fs/promises';
import path from 'node:path';

export const FILM_TEMPLATE = `/**
 * One film is one function: tick(frame) paints frame \`frame\`.
 *
 * Everything that moves must be derived from \`frame\` alone — no clocks, no
 * randomness, no state carried between frames. See AGENTS.md for the rules.
 *
 * \`ctx\`, \`api\` and \`audio\` are provided; nothing else is in scope.
 */

function easeOutCubic(value) {
  return 1 - Math.pow(1 - value, 3);
}

export function tick(frame) {
  const { W, H, d, t } = api;
  const progress = d > 0 ? Math.min(1, t / d) : 0;
  const cx = W / 2;
  const cy = H / 2;
  const radius = Math.min(W, H) * (0.06 + 0.18 * easeOutCubic(progress));

  ctx.fillStyle = '#050814';
  ctx.fillRect(0, 0, W, H);

  const glow = ctx.createRadialGradient(cx, cy, 0, cx, cy, radius * 2.4);
  glow.addColorStop(0, 'rgba(78, 168, 255, 0.55)');
  glow.addColorStop(1, 'rgba(78, 168, 255, 0)');
  ctx.fillStyle = glow;
  ctx.fillRect(0, 0, W, H);

  ctx.beginPath();
  ctx.arc(cx, cy, radius, 0, Math.PI * 2);
  ctx.fillStyle = '#4ea8ff';
  ctx.fill();

  ctx.fillStyle = '#e8f0ff';
  ctx.font = \`\${Math.round(H * 0.07)}px system-ui, sans-serif\`;
  ctx.textAlign = 'center';
  ctx.textBaseline = 'middle';
  ctx.globalAlpha = Math.min(1, progress * 3);
  ctx.fillText('ticktoon', cx, cy);
  ctx.globalAlpha = 1;
}
`;

export const CONFIG_TEMPLATE = `{
  "width": 1920,
  "height": 1080,
  "fps": 30,
  "duration": 10,
  "background": "#050814",
  "seed": 1,
  "entry": "film.mjs",
  "resources": []
}
`;

export const AGENTS_TEMPLATE = `# ticktoon 项目

影片就是一个函数：\`film.mjs\` 里的 \`export function tick(frame)\` 决定第 \`frame\` 帧画什么。
没有时间轴文件、没有组件树、没有 scene。

## 命令

| 目的 | 命令 |
| --- | --- |
| 截几帧自查 | \`npx ticktoon shot 0.5 3 7.5\` → \`.ticktoon/shots/*.png\` |
| 拼联系表 | \`npx ticktoon sheet 0 2 4 6 8 --columns 3\` → 一张 jpg |
| 出片 | \`npx ticktoon render --out out/film.mp4\` |
| 开预览窗口 | \`npx ticktoon preview\`（给人看，agent 不需要） |

改完 \`film.mjs\` 直接再跑命令即可。宿主浏览器会复用，不需要重启任何服务。

## tick(frame) 的硬规则

1. 时间只能由 frame 推导：\`t = frame / fps\`。禁止 \`Date.now()\`、\`performance.now()\`、\`setTimeout\`、\`requestAnimationFrame\`。
2. 每帧必须是纯函数：同一个 frame 必须画出同样的像素。
3. 不能有模块级可变状态（\`let n = 0\` 会被拒绝）。常量、纯函数、句柄可以放模块级。
4. 不能用 \`Math.random()\`。要随机用 \`api.rng('id')\`，它由 seed + frame 派生，可重放。
5. \`api\` 只能在 \`tick\` 内部使用；模块顶层访问 \`api.t\` 会被拒绝。
6. \`api.img('x')\`、\`api.data('x')\`、\`api.video('x', t)\` 里的名字必须先在 \`ticktoon.json\` 的 \`resources\` 声明。
7. 不能 import npm 包。相对路径的本地模块可以。

## 可用的三个自由变量

\`ctx\`（CanvasRenderingContext2D）、\`api\`、\`audio\`。

\`\`\`js
api.frame          // 绝对帧号，与 tick(frame) 收到的一致
api.t              // 秒：frame / fps
api.fps            // 帧率
api.d              // 时长（秒）
api.W / api.H      // 逻辑宽高，ctx 已按此坐标系变换
api.cues           // 字幕提示 [{ text, start, end, chars }]
api.seed           // 影片种子
api.rng(id)        // 确定性随机数发生器，返回 () => number
api.img(name)      // 图像；未加载完会自动中断本帧并在同帧重试，不用判空
api.data(name)     // Uint8Array
api.video(name, sourceTime)  // 指定源时间的视频帧
api.canvas(w, h)   // 离屏画布 { ctx, width, height, blit(target, x, y) }
api.THREE / api.renderer / api.three(key, opts) / api.model(src, opts)  // 3D

audio.sfx('pcm', { data, rate, gain, pan, loop, dur })  // 音效；素材由影片自己生成或从 assets 读取
\`\`\`

## 改尺寸和时长

\`ticktoon.json\` 里的 \`width\` / \`height\` / \`fps\` / \`duration\`。\`fps\` 必须整除 48000
（音频按帧切块），30 / 25 / 24 / 60 都安全。

## 资源

把文件放 \`assets/\`，然后在 \`ticktoon.json\` 里声明：

\`\`\`json
"resources": [{ "type": "image", "name": "logo", "src": "assets/logo.png" }]
\`\`\`

之后就能在 \`tick\` 里 \`api.img('logo')\`。
`;

interface PackageJson {
  scripts?: Record<string, string>;
  devDependencies?: Record<string, string>;
  private?: boolean;
  type?: string;
  [key: string]: unknown;
}

async function exists(file: string): Promise<boolean> {
  try {
    await access(file);
    return true;
  } catch {
    return false;
  }
}

async function packageVersion(): Promise<string> {
  try {
    const raw = await readFile(new URL('../../package.json', import.meta.url), 'utf8');
    const parsed = JSON.parse(raw) as { version?: string };
    return parsed.version ?? 'latest';
  } catch {
    return 'latest';
  }
}

function runNpmInstall(dir: string): Promise<boolean> {
  return new Promise((resolve) => {
    const child = spawn(process.platform === 'win32' ? 'npm.cmd' : 'npm', ['install', '--no-audit', '--no-fund'], {
      cwd: dir,
      stdio: 'ignore',
      shell: process.platform === 'win32',
    });
    child.on('error', () => resolve(false));
    child.on('exit', (code) => resolve(code === 0));
  });
}

export interface InitOptions {
  /** Set false to skip `npm install`. */
  install?: boolean;
  /** Overwrite files that already exist. Off by default; init must be idempotent. */
  force?: boolean;
}

export interface InitResult {
  dir: string;
  created: string[];
  kept: string[];
  installed: boolean;
}

async function writeOnce(dir: string, name: string, content: string, force: boolean, result: InitResult): Promise<void> {
  const file = path.join(dir, name);
  if (!force && (await exists(file))) {
    result.kept.push(name);
    return;
  }
  await writeFile(file, content, 'utf8');
  result.created.push(name);
}

export async function initProject(dir: string, options: InitOptions = {}): Promise<InitResult> {
  const root = path.resolve(dir);
  await mkdir(root, { recursive: true });
  await mkdir(path.join(root, 'assets'), { recursive: true });

  const result: InitResult = { dir: root, created: [], kept: [], installed: false };
  const force = options.force === true;

  await writeOnce(root, 'film.mjs', FILM_TEMPLATE, force, result);
  await writeOnce(root, 'ticktoon.json', CONFIG_TEMPLATE, force, result);
  await writeOnce(root, 'AGENTS.md', AGENTS_TEMPLATE, force, result);

  const packageFile = path.join(root, 'package.json');
  const version = await packageVersion();
  let manifest: PackageJson = { private: true, type: 'module' };
  if (await exists(packageFile)) {
    try {
      manifest = JSON.parse(await readFile(packageFile, 'utf8')) as PackageJson;
    } catch {
      result.kept.push('package.json');
      manifest = { private: true, type: 'module' };
    }
    result.kept.push('package.json');
  } else {
    result.created.push('package.json');
  }
  manifest.devDependencies = { ...(manifest.devDependencies ?? {}) };
  manifest.devDependencies.ticktoon = manifest.devDependencies.ticktoon ?? (version === 'latest' ? 'latest' : `^${version}`);
  manifest.scripts = {
    ...(manifest.scripts ?? {}),
    ...(manifest.scripts?.shot ? {} : { shot: 'ticktoon shot' }),
    ...(manifest.scripts?.render ? {} : { render: 'ticktoon render' }),
  };
  await writeFile(packageFile, `${JSON.stringify(manifest, null, 2)}\n`, 'utf8');

  if (options.install !== false) {
    result.installed = await runNpmInstall(root);
  }
  return result;
}
