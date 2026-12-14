/**
 * Turns an empty directory into a ticktoon project.
 *
 * The value here is not saving keystrokes: `AGENTS.md` is the contract an agent
 * reads before writing a single line of film code, and the project files are the
 * whole authoring surface. `init` is idempotent — running it twice must never
 * overwrite a film that someone already wrote.
 *
 * A project is TypeScript by default. Types are erased before the film runs, so
 * they cost nothing at render time, and they are the only part of the authoring
 * contract that cannot drift away from the engine: `ticktoon/film` is generated
 * from the same source the renderer uses.
 */
import { spawn } from 'node:child_process';
import { access, mkdir, readFile, writeFile } from 'node:fs/promises';
import path from 'node:path';
import { CONFIG_FILE, type ProjectConfig } from './project.js';

export const FILM_TEMPLATE = `/**
 * One film is one function: tick(frame) paints frame \`frame\`.
 *
 * Everything that moves must come from \`frame\` alone — no clocks, no random, no
 * state carried between frames. Types are erased before the film runs, so they
 * cost nothing at render time and catch mistakes while you edit.
 */
import type { FilmApi } from 'ticktoon/film';

const easeOutCubic = (value: number): number => 1 - Math.pow(1 - value, 3);

/** Helpers take api as an argument, so none of them can reach for a clock of its own. */
const phase = (api: FilmApi, speed: number): number => (api.t * speed) % (Math.PI * 2);

export function tick(frame: number): void {
  const { W, H, d, fps } = api;
  const t = frame / fps; // Time has exactly one source: the frame number.
  const progress = d > 0 ? Math.min(1, t / d) : 0;
  const cx = W / 2;
  const cy = H / 2;
  const radius = Math.min(W, H) * (0.06 + 0.18 * easeOutCubic(progress));

  ctx.fillStyle = '#050814';
  ctx.fillRect(0, 0, W, H);

  const glow = ctx.createRadialGradient(cx, cy, 0, cx, cy, radius * 2.4);
  glow.addColorStop(0, \`rgba(78, 168, 255, \${0.35 + 0.2 * Math.sin(phase(api, 2.2))})\`);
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
  "entry": "film.ts",
  "timeline": "timeline.json",
  "resources": []
}
`;

export const TIMELINE_TEMPLATE = `{
  "audio": [],
  "cues": []
}
`;

/**
 * The three injected values, declared globally.
 *
 * They have to be globals: the runtime calls `tick` directly, so there is no
 * import to receive them from. Keeping the declaration in the project rather
 * than in the package means a host that injects more can say so here.
 */
export const ENV_DTS = `/**
 * The three values ticktoon injects into tick(frame).
 *
 * Declared globally because the runtime calls your tick function directly —
 * there is no import to receive them from.
 */
import type { FilmApi, FilmAudio } from 'ticktoon/film';

declare global {
  /** The film's 2D context, already scaled to the logical width and height. */
  const ctx: CanvasRenderingContext2D;
  /** Frame-derived state: time, size, resources, 3D. */
  const api: FilmApi;
  /** Where the film puts sound; the engine owns playback and mixing. */
  const audio: FilmAudio;
}

export {};
`;

export const TSCONFIG_TEMPLATE = `{
  "compilerOptions": {
    "target": "ES2022",
    "lib": ["ES2022", "DOM"],
    "module": "ESNext",
    "moduleResolution": "Bundler",
    "strict": true,
    "noEmit": true,
    "skipLibCheck": true,
    "allowImportingTsExtensions": true,
    "types": []
  },
  "include": ["**/*.ts", "**/*.d.ts"],
  "exclude": ["node_modules", "out"]
}
`;

export const AGENTS_TEMPLATE = `# ticktoon 项目

影片就是一个函数：\`film.ts\` 里的 \`export function tick(frame)\` 决定第 \`frame\` 帧画什么。
没有时间轴文件、没有组件树、没有 scene。

## 命令

| 目的 | 命令 |
| --- | --- |
| 类型自检 | \`npx tsc --noEmit\` |
| 截几帧自查 | \`npx ticktoon shot 0.5 3 7.5\` → \`.ticktoon/shots/*.png\` |
| 拼联系表 | \`npx ticktoon sheet 0 2 4 6 8 --columns 3\` → 一张 jpg |
| 出片 | \`npx ticktoon render --out out/film.mp4\` |
| 开工作台 | \`npx ticktoon workbench\`（给人看，agent 不需要） |

改完 \`film.ts\` 或 \`timeline.json\` 直接再跑命令即可。宿主浏览器会复用，不需要重启任何服务。

## 类型就是说明书

\`ctx\` / \`api\` / \`audio\` 三个自由变量的类型来自 \`ticktoon/film\`：

\`\`\`ts
import type { FilmApi } from 'ticktoon/film';
\`\`\`

写错成员名、参数类型或资源名时 \`npx tsc --noEmit\` 立刻报出来，比跑一次 render 便宜得多。
完整成员清单在 \`node_modules/ticktoon/dist/film/code-film.d.ts\`，或运行 \`npx ticktoon\` 看速查。
往 \`ticktoon.json\` 加了资源后，重跑 \`npx ticktoon\` 刷新 \`ticktoon.resources.d.ts\`。

## tick(frame) 的硬规则

1. 时间只能由 frame 推导：\`t = frame / api.fps\`。禁止 \`Date.now()\`、\`performance.now()\`、\`setTimeout\`、\`requestAnimationFrame\`。
2. 每帧必须是纯函数：同一个 frame 必须画出同样的像素。
3. 不能有模块级可变状态（\`let n = 0\` 会被拒绝）。常量、纯函数、句柄可以放模块级。
4. 不能用 \`Math.random()\`。要随机用 \`api.random()\`——零参数，每次调用返回一个 0..1 的数，可重放。
5. \`api\` / \`audio\` 只能在 \`tick\` 内部使用；模块顶层访问 \`api.t\` 会被拒绝。
6. \`api.image('x')\`、\`api.data('x')\`、\`api.video('x', t)\` 里的名字必须先在 \`ticktoon.json\` 的 \`resources\` 声明。
7. 不能 import npm 包。本地模块用相对路径，必须写成 TypeScript：\`'./lib/ease'\` 或 \`'./lib/ease.ts'\`，不能用 \`.js/.mjs/.mts\`。

以上七条都有对应的编译期诊断，报错会直接写出应该改成什么。

## 随机数

\`api.random()\` 就是一个可重放的 \`Math.random\`：零参数，每次调用返回下一个 0..1 的数。同一帧内第 n 次调用永远是同一个值（每帧游标归零），所以星星位置、粒子色相、固定相位跨帧恒定，seek / 截帧 / 导出都一致。

- 随手调用即可，不需要 id、不需要编号：\`api.random() * W\`、\`api.random() * 360\`。
- 随机值由**调用顺序**决定。在中间插入一次 \`api.random()\` 会让后面的值顺移——要小心别在循环中途多加调用。
- 随机只负责"固定的不规则值"。要让东西动起来用 \`api.t\` 的数学函数：\`0.5 + 0.5 * Math.sin(api.t * 3 + phase)\`，其中 \`phase = api.random() * Math.PI * 2\`。不要用随机模拟连续运动。

## 改尺寸和时长

\`ticktoon.json\` 里的 \`width\` / \`height\` / \`fps\` / \`duration\`。\`fps\` 必须整除 48000
（音频按帧切块），30 / 25 / 24 / 60 都安全。

## 资源

把文件放 \`assets/\`，然后在 \`ticktoon.json\` 里声明：

\`\`\`json
"resources": [{ "type": "image", "name": "logo", "src": "assets/logo.png" }]
\`\`\`

之后就能在 \`tick\` 里 \`api.image('logo')\`，名字写错编辑器会提示。

## 声音

文件音频和字幕时间轴放在 \`timeline.json\`，\`src\` 写项目相对路径：

\`\`\`json
{
  "audio": [
    { "src": "assets/bgm.mp3", "at": 0, "duration": 10, "role": "bgm", "volume": 0.4 },
    { "src": "assets/voice.mp3", "at": 1.2, "duration": 3.1, "role": "narration" }
  ],
  "cues": [
    { "text": "第一句字幕", "start": 1.2, "end": 3.4 }
  ]
}
\`\`\`

- \`duration\` 可省略，默认到影片结尾。
- cue 的 \`chars\` 可省略；需要逐字高亮时再提供。
- 代码当场合成的声音仍用 \`audio.sfx('pcm', { data, rate, gain, pan, loop, dur })\`。
- 不要用 \`api.data()\` 读音频文件自己解码；文件音频统一走 \`timeline.json\`。
`;

/**
 * Declared resources as a module augmentation.
 *
 * This is what makes `api.image('logo')` reject a name the project never declared.
 * It is derived from `ticktoon.json`, so it is regenerated rather than kept.
 */
export function resourceTypes(config: Partial<ProjectConfig>): string {
  const lines = (config.resources ?? []).map(
    (resource) => `    ${JSON.stringify(resource.name)}: ${JSON.stringify(resource.type)};`,
  );
  return `/**
 * Declared resources, as types. Regenerated by \`npx ticktoon\` from ticktoon.json.
 *
 * Augmenting ResourceMap is what makes api.image('logo') reject a name that is not
 * declared, so the check and the config cannot drift apart. Do not edit by hand:
 * add the resource to ticktoon.json and run \`npx ticktoon\` again.
 */
export {};

declare module 'ticktoon/film' {
  interface ResourceMap {
${lines.length > 0 ? lines.join('\n') : '    // No resources declared yet.'}
  }
}
`;
}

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

  await writeOnce(root, 'film.ts', FILM_TEMPLATE, force, result);
  await writeOnce(root, CONFIG_FILE, CONFIG_TEMPLATE, force, result);
  await writeOnce(root, 'timeline.json', TIMELINE_TEMPLATE, force, result);
  await writeOnce(root, 'tsconfig.json', TSCONFIG_TEMPLATE, force, result);
  await writeOnce(root, 'ticktoon.env.d.ts', ENV_DTS, force, result);
  await writeOnce(root, 'AGENTS.md', AGENTS_TEMPLATE, force, result);

  // Derived from ticktoon.json, so it is rewritten every run: a stale resource
  // list would reject names the project does have, or accept ones it does not.
  const configFile = path.join(root, CONFIG_FILE);
  let config: Partial<ProjectConfig> = {};
  try {
    config = JSON.parse(await readFile(configFile, 'utf8')) as Partial<ProjectConfig>;
  } catch {
    // A hand-broken config is reported by the compiler; the augmentation is
    // still written so the project keeps type-checking while it is fixed.
  }
  await writeFile(path.join(root, 'ticktoon.resources.d.ts'), resourceTypes(config), 'utf8');
  result.created.push('ticktoon.resources.d.ts');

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
  manifest.devDependencies.typescript = manifest.devDependencies.typescript ?? '^5.7.0';
  manifest.scripts = {
    ...(manifest.scripts ?? {}),
    ...(manifest.scripts?.check ? {} : { check: 'tsc --noEmit' }),
    ...(manifest.scripts?.shot ? {} : { shot: 'ticktoon shot' }),
    ...(manifest.scripts?.render ? {} : { render: 'ticktoon render' }),
  };
  await writeFile(packageFile, `${JSON.stringify(manifest, null, 2)}\n`, 'utf8');

  if (options.install !== false) {
    result.installed = await runNpmInstall(root);
  }
  return result;
}
