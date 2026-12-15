# Ticktoon 3.0 引擎使用

[English](engine.md) | **简体中文**

**读者：** 想把 Ticktoon 集成进自有浏览器应用、或需要 Player / 导出 / 编译器 API 的开发者。如果你只是用 CLI 写一部影片，项目里生成的 `AGENTS.md` 就够了，不必读本文。

本文是 Ticktoon 3.0 的使用说明。协议字段以 [`dist/protocol.d.ts`](../dist/protocol.d.ts) 为准；内部结构和缓存模型见[设计与实现](internals.zh-CN.md)；版本变化见 [3.0 更新说明](release-3.0.zh-CN.md)。

## 1. 安装与环境

Ticktoon 3.0 当前是 `next` 标签上的预发布版本：

```bash
npm install ticktoon@next
# 或者在空目录创建项目：
npx ticktoon@next my-film
```

- 运行时是浏览器：需要 Canvas 和 WebCodecs，Chrome 120+ 是验证基准。
- 从仓库构建需要 Node.js 22+。
- Three.js 不随主入口打包；使用 3D 时由宿主注入。
- `ticktoon/compiler` 是 Node 专用编译与诊断入口，不进入浏览器运行时。

## 2. 两种使用方式

### 项目模式：主要入口

一个项目是一个独立文件夹：

```text
my-film/
  film.ts
  ticktoon.json
  timeline.json
  narration.txt
  assets/
  scripts/voice.mjs
  scripts/edge-tts.mjs
  tsconfig.json
  AGENTS.md
```

```bash
npx ticktoon@next my-film
cd my-film
npx ticktoon workbench
npx ticktoon shot 1.2 4.6
npx ticktoon render --out out/film.mp4
npm run voice -- --write
```

- 不需要 bundler、dev server 或手写页面。
- 新项目必须建独立文件夹；当前目录初始化必须显式 `--here`。
- 工作台在宿主浏览器的普通标签页中打开，负责播放、暂停、逐帧、seek，以及概览 / 音频 / 字幕 / 圈注侧栏，源码变化后原地更新。
- 页面内可以直接保存当前帧、导出 MP4；命令行 `shot` / `render` 仍然用于 Agent 和自动化。
- 截图默认写到 `<项目根>/.ticktoon/shots`，命令行导出默认写到 `<项目根>/.ticktoon/exports`。
- `npx ticktoon` 在项目内只报告状态；项目外提示指定项目名或 `--here`。
- `narration.txt` 一行一句旁白/字幕。`npm run voice -- --write` 用内置的 Node Edge TTS 客户端（仅依赖 `ws`）生成 `assets/narration/`，并替换 `timeline.json` 里的旁白和 cues。Edge 返回真实词边界，词内字符均分。默认项目已经带一份旁白，这一步是可选的。

项目模式的资源、音频和字幕配置见第 5、6 节。

### 圈注反馈

工作台可以暂停在某一帧，用画笔圈出问题并写一句描述。保存后：

```text
.ticktoon/annotations.json
.ticktoon/annotations/<id>.png
```

- 每条圈注包含时间、帧号、描述、归一化笔迹坐标和合成截图；
- 状态为 `open` / `resolved` / `dismissed`；
- Agent 用 `npx ticktoon feedback --json` 读取未处理项和截图路径；
- 处理完用 `npx ticktoon feedback resolve <id>`，不要删除 `annotations.json`。

圈注不是编辑器：不能拖动画面元素，也不会自动改代码。

### 直接浏览器集成

如果你已经有自己的浏览器应用，也可以直接使用 `Player` 和 `exportFilm`：

```ts
import { Player } from 'ticktoon';

const player = new Player(film, { three });
await player.ready;
document.body.append(player.canvas);
await player.renderAt(0);
```

这条路径不依赖 CLI、项目目录或工作台；`film` 是你自己构造并校验的 `Film` 对象。

## 3. 影片模型

一个 `Film` 包含：

- `width`、`height`、`fps`、`duration`
- `code`：编译后的 JavaScript 工厂体
- 可选 `background`、`seed`、`cues`、`resources`、`audio`

没有 scene 列表、场景起点或场景相对时间。全片只有一个绝对帧坐标：

```text
t = frame / fps
```

`code` 在 `ready` 后只求值一次，必须声明：

```js
function tick(frame) {
  const t = api.t; // 全片绝对秒数
  // 画当前帧
}
```

顶层的 `const`、纯函数和设备句柄只建立一次。`api.frame`、`api.t`、随机数、图片/data/视频读取、`api.model` 和 `audio.sfx` 只能在帧执行期间使用。不要保存上一帧时间、局部进度或累计模拟状态。

作者项目只支持 TypeScript：

- 入口和本地模块使用 `.ts`；
- `*.d.ts` 只用于声明，不参与打包；
- `.js/.mjs/.mts/.cjs` 源码或 import 会被编译器拒绝，并给出改名修复。

### 随机数

`api.random()` 是一个**可重放的 `Math.random`**：零参数，每次调用返回下一个 `[0, 1)` 的数。每帧开始时游标归零，值由 `hash(seed, cursor)` 派生——没有时钟、没有全局序列。因此同一帧的第 n 次调用永远是同一个数，星星位置、粒子色相、固定相位跨帧恒定，帧在重试、预取、seek 和导出重算时都一致。

```js
const x = api.random() * api.W;                    // 每颗星星一个固定的横坐标
const y = api.random() * api.H;
const phase = api.random() * Math.PI * 2;          // 固定相位
const alpha = 0.5 + 0.5 * Math.sin(api.t * 3 + phase); // 动作用 api.t，不是随机
```

- 随机值由**调用顺序**决定：在中间多调用一次 `api.random()`，后面的值会顺移。这是 `Math.random` 本身的语义。
- 随机负责"固定的不规则值"；连续运动用 `api.t` 的 sin/cos 或插值。
- `Math.random()` 仍被禁用，编译器 fix 会指向 `api.random()`。
- 3.0 已移除旧的 `api.rng(id)` 和两参数 random；使用旧写法会得到带迁移提示的诊断。

## 4. Player

```ts
import { Player } from 'ticktoon';

const player = new Player(film, { three });
await player.ready; // 校验协议、准备字体、求值一次影片工厂

document.body.append(player.canvas);

const drawMs = await player.render(216); // 等资源、同帧重试
await player.renderAt(7.2);

player.tick(216); // 资源已就绪时的同步底层入口

player.dispose();
```

- `tick(frame)` 同步、无返回值；资源 miss 时抛出内部 `AssetPending`。
- `render()` 等待加载并重试同一帧，按调用顺序串行执行。
- 返回值是成功绘制的同步耗时，不含资源等待。
- `frameAt(seconds)` / `secondsAt(frame)` 做时间换算；帧号必须是 `[0, totalFrames - 1]` 内的整数。
- `resourceStats()` 和 `assetStats()` 分别报告原始资源缓存和粗粒度资产组统计。

## 5. 资源

### 声明

项目模式在 `ticktoon.json` 中声明资源：

```json
{
  "resources": [
    { "type": "image", "name": "logo", "src": "assets/logo.png" },
    { "type": "data", "name": "map", "src": "assets/map.json" },
    { "type": "video", "name": "clip", "src": "assets/clip.mp4" },
    { "type": "font", "name": "Display", "src": "assets/Display.woff2" }
  ]
}
```

- 项目本地 `src` 必须位于 `assets/`；宿主把它改写成同源的 `/assets/...` URL。
- 绝对远程 URL 仍可用，但需要远端允许 CORS。
- 直接浏览器集成时，`src` 由你的宿主自己提供。

### 读取

```js
const image = api.image('logo');
const bytes = api.data('map');
const videoFrame = api.video('clip', 3.5); // 3.5 是源视频时间
```

- `type` 是可扩展字符串；核心类型是 `image`、`font`、`video`、`data`。
- 图片和 data 首次使用时加载；字体在 `ready` 前加载并常驻。
- 未就绪不会返回 null，也不会使用替代图形；`render()` 等待后重试。
- `data` 始终是原始 `Uint8Array`，引擎不解析 JSON/CSV/GLB。
- 视频按 `(src, sourceTime)` 共享解码器和帧缓存。
- 图片/data 有界 LRU，默认 2 GiB；视频帧缓存默认 512 MiB。

### 字体

字体的 `name` 就是 CSS `FontFace` family：

```ts
ctx.font = '700 64px "Display", "Microsoft YaHei", sans-serif';
```

### 模型

```js
api.model('assets/city.glb', {
  rect: { x: 0, y: 0, width: api.W, height: api.H },
});
```

`api.model` 负责取数、GLB 解析、默认 layer、动画、transform、绘制和整组释放。模型路径使用项目相对路径；编译器会检查字面量路径是否存在，缺失时报 `FILM_MODEL_MISSING`。内部的 `AssetStream` 不暴露给作者 `api`。

## 6. 音频与时间轴

项目模式在 `timeline.json` 中声明文件音频和字幕：

```json
{
  "audio": [
    { "src": "assets/bgm.mp3", "at": 0, "role": "bgm", "volume": 0.4 },
    { "src": "assets/voice/001.mp3", "at": 1.2, "duration": 3.1, "role": "narration" }
  ],
  "cues": [
    { "text": "第一句字幕", "start": 1.2, "end": 3.4 }
  ]
}
```

`ticktoon.json` 用 `"timeline": "timeline.json"` 引用它。

- `duration` 可省略，默认到影片结尾。
- `cues` 的 `chars` 可省略；需要逐字高亮时再提供。
- 文件音频进入 `Film.audio`；字幕进入 `Film.cues` 和 `api.cues`。
- 文件音频支持 seek；工作台会同步播放。

程序化声音仍在 `tick()` 中生成：

```ts
audio.sfx('pcm', {
  data: hit,      // mono Float32Array
  rate: 48000,
  gain: 0.3,
  pan: 0,
  dur: 0.5,
  loop: false,
});
```

PCM 只保证顺序播放；直接 seek 可能漏掉更早触发的 PCM。引擎负责重采样到 48 kHz、淡出、预览调度和导出混音；失败帧的 SFX 不会重复提交。

导出音频为 AAC-LC、48 kHz、立体声、128 kbps；fps 必须整除 48000。

## 7. 导出 MP4

```ts
import { exportFilm } from 'ticktoon/io';

const stream = await exportFilm(film, {
  quantizer: 20,
  resourceCacheBytes: 2 * 1024 ** 3,
  videoCacheBytes: 512 * 1024 ** 2,
  onProgress: (progress) => console.log(progress),
  onFrame: ({ frame, time, drawMs }) => console.log({ frame, time, drawMs }),
});

await stream.pipeTo(writable);
```

`writable` 是浏览器提供的 `WritableStream`。完整实现见 [`examples/src/main.ts`](../examples/src/main.ts)。渲染在首次读取流时开始；取消、错误和完成都会清理播放器、解码器、临时文件和编码器。

常用选项：`bitrate`、`quantizer`、`videoCodec`、`three`、`onVideoEncoder`、`onAudioEncoder`、`onStorageBackend`、`onStorageFallback`。MP4 使用 `fastStart: 'reserve'`；临时文件优先 OPFS，回退到分页内存。

项目模式的 `render` 会复用工作台页面，但导出使用独立 Player 和开始时的 film 快照。

## 8. 多文件编译与 QA

`compileFilm()` 是 Node 专用入口：

```ts
import { compileFilm, locateFilmError } from 'ticktoon/compiler';

const result = await compileFilm(files, {
  entry: 'film.ts',
  resources: [
    { type: 'image', name: 'logo', src: 'assets/logo.png' },
  ],
  assets: ['assets/logo.png', 'assets/city.glb'],
  hostGlobals: ['TT', 'FONTS'],
});
```

- 只接受 `.ts` 入口和本地模块；`*.d.ts` 被忽略。
- 检查语法、未定义标识符、外部 npm import、确定性禁用 API、顶层可变状态、顶层帧访问和字面量资源引用。
- 检查 `api.model` 字面量路径是否存在，缺失时报 `FILM_MODEL_MISSING`。
- 每条 error 都带 `fix`。
- `locateFilmError(sourceMap, error)` 把 `new Function` 栈映射回原始文件行号。

## 9. Three.js

宿主注入 `three` 后，影片可使用 `api.THREE`、`api.renderer`、`api.three(key, options)` 和 `api.model(...)`。WebGLRenderer 在首次访问时惰性创建。

```js
const stage = api.three('stage', {
  rect: { x: 0, y: 0, width: api.W, height: api.H },
  fov: 46,
});
stage.camera.position.set(0, 2, 8);
stage.camera.lookAt(0, 0, 0);
stage.draw(ctx);
```

- 所有 3D 图层共享一个 WebGLRenderer，通过 viewport/scissor 合成。
- `api.model` 负责标准 GLB 的加载、单片段动画、transform 和整组释放。
- 动画按全片绝对时间求值，不累积 `deltaTime`。
- 图层、相机、geometry、material 不能保存上一帧姿态；每帧由绝对时间重新计算。
- 当前只支持单 clip，不含混合、IK 或动画状态机。

## 10. 已知限制

- 工作台是前台进程；后台常驻和多项目隔离尚未实现。
- 代码合成的 PCM 不保证任意 seek；文件音频支持 seek。
- 页面内导出优先用 File System Access API 流式写盘；不支持时回退为内存 Blob。长片导出仍需要分块写盘。
- SRT/VTT 解析由上游工具负责，不属于引擎。
- 高级 3D interop（受管 render target、深度交错、分层调试）尚未实现。

## 11. 相关文档

- [3.0 更新说明](release-3.0.zh-CN.md)
- [设计与实现](internals.zh-CN.md)
- [协议类型 `protocol.d.ts`](../dist/protocol.d.ts)
- [示例影片](../examples/src/film.ts)
