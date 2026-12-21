# Ticktoon 3.0 引擎使用

[English](engine.md) | **简体中文**

**读者：** 想把 Ticktoon 集成进自有浏览器应用、或需要 Player / 导出 / 编译器 API 的开发者。如果你只是用 CLI 写影片，请读 [`AGENTS.md`](AGENTS.md)——创作契约随引擎发布，每个项目的 `README.md` 都指向它。本文侧重嵌入和宿主集成，普通影片创作不必读。

本文是 Ticktoon 3.0 的使用说明。协议字段以 [`dist/protocol.d.ts`](../dist/protocol.d.ts) 为准；内部结构和缓存模型见[设计与实现](internals.zh-CN.md)；版本变化见 [3.0 更新说明](release-3.0.zh-CN.md)。

## 1. 安装与环境

安装 Ticktoon 3.0：

```bash
npm install ticktoon
# 或者新建一个项目文件夹：
npx ticktoon init my-film
```

- 运行时是浏览器：需要 Canvas 和 WebCodecs，Chrome 120+ 是验证基准。
- CLI 与仓库构建需要 Node.js 18.18+，推荐使用当前 LTS。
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
  README.md
```

```bash
npx ticktoon init my-film
npx ticktoon workbench ./my-film
npx ticktoon shot 1.2 4.6 --project ./my-film
npx ticktoon render --project ./my-film --out ./my-film/out/film.mp4

cd my-film
npm run voice -- --write
```

- 不需要 bundler、dev server 或手写页面。
- `init [dir]` 默认初始化当前目录；非空且不是 Ticktoon 项目的目录会被拒绝。加 `--open` 会在初始化后后台启动 workbench 并打开编辑器。模板位于 `templates/`：`shared/` 存放项目 README、配置和脚本，`starter/`（默认）与 `intro/` 提供影片覆盖层；完整案例影片放在独立的 `ticktoon/ticktoon.github.io` 仓库中。
- 工作台在宿主浏览器的普通标签页中打开，负责播放、暂停、逐帧、seek，以及概览 / 音频 / 字幕 / 圈注侧栏。没有文件 watcher；改完代码运行 `npx ticktoon reload`，或让 `shot` / `render` 自动重新编译。
- 页面内可以直接保存当前帧（JPEG q0.92）、把当前帧设为封面、导出 MP4；命令行 `shot` / `render` 仍然用于 Agent 和自动化。设封面会写项目根的 `poster.jpg`（已存在时先确认替换），`bundle` 打包时会自动带上它。
- 截图默认写到 `<项目根>/.ticktoon/shots`（JPEG q0.92，`--png` 改无损），命令行导出默认写到 `<项目根>/.ticktoon/exports`。`sheet --evenly 5` 会把片长等分 5 段、取每段中点（首尾的淡入淡出帧不会占格子），需要具体时间点时显式传入。
- 对已有项目执行 `npx ticktoon init` 会刷新 `ticktoon.resources.d.ts` 等生成物，但不会覆盖已编写的 film/config。`README.md` 也是生成物，但它由每次编译校准、不只靠 `init`，所以始终与已安装的引擎一致；升级就是 `npm i -D ticktoon@<版本>` 之后照常跑任意命令。旧版本创建的项目里还留着旧的内置 `AGENTS.md`，第一次编译会把它移到 `.ticktoon/AGENTS.legacy.md`，不删除。
- 同一时刻只有一个 active 项目工作台；打开另一个项目会停止旧编辑器服务。`shot` / `sheet` / `render` 使用独立临时 receiver 和专属标签页，不依赖也不会关闭正在运行的 workbench。需要交互审片时显式运行 `workbench [dir]`（前台）或 `--detach`；可用 `workbench .` 打开当前项目；当前目录是项目集合时，打开选择器并列出全部子项目，而不修改持久化用户配置；`close` 停止当前 workbench 和浏览器，并清理失效状态。`feedback` 只读写圈注文件。命令依次使用显式 `--project`、当前目录项目、当前 active workbench。进入已安装依赖的项目后，`npx ticktoon` 会优先使用项目本地的 3.x。
- `narration.txt` 一行一句旁白/字幕。`npm run voice -- --write` 用内置的 Node Edge TTS 客户端（仅依赖 `ws`）生成 `assets/audio/narration/`，并替换 `timeline.json` 里的旁白和 cues。Edge 返回真实词边界，词内字符均分。`intro` 模板自带旁白；精简的 `starter` 模板音频为空，是否生成旁白由项目决定。

项目模式的资源、音频和字幕配置见第 5、6 节。

### 浏览器 Bundle

`bundle` 是用于静态托管和浏览器分发的构建期命令。它编译单个项目或目录下的全部直接子项目，不启动 Chrome：

```bash
npx ticktoon bundle . --out site
```

输出包含 `projects.json` 索引，以及每个项目的 `projects/<name>/film.json`、`sources.json`、复制后的素材和封面图，同时生成浏览器可直接运行的 `runtime/`。`sources.json` 列出项目里的全部文件（跳过 `node_modules` 和构建产物）：文本文件带内容，视频、音频、图片、字体以及超过 256 kB 的文件只记 `size` 并标 `binary: true`，好让源码浏览界面把不能当文本看的文件灰掉而不是显示出乱码。索引里的 `title` / `author` / `description` 来自项目的 `ticktoon.json`；`title` 留空时用文件夹名（`cinematic-demo` → `Cinematic Demo`），`author` / `description` 留空就不写进索引。`film.json` 就是工作台使用的运行时数据，资源 URL 相对于托管页面的 HTML 文档。生成目录可交给任意静态托管；Node 只参与构建，不出现在最终浏览器播放器中。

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

项目使用 `film.ts` 加 `scenes/scene1.ts`、`scene2.ts` 的结构。编译器把它们合成同一个 film，共享同一份 `ctx` / `api` / `audio`；场景只是普通绘制函数，不是运行时 Scene 对象、独立时钟或生命周期所有者。只有多个场景真正复用时才提取普通共享模块。完整创作规则见 [`AGENTS.md`](AGENTS.md)。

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

`api.model` 负责取数、GLB 解析、默认 layer、动画、transform、绘制和整组释放。与 image/data/video/font 资源不同，模型**不需要**在 `resources` 里声明，也不使用逻辑资源名，直接传 `assets/...` 字面量路径即可；编译器会检查文件是否存在，缺失时报 `FILM_MODEL_MISSING`。推荐使用自包含的 `.glb`。`ModelOptions` 包含 `rect`、`fov`、`camera`、`position`、`rotation`、`scale`、`animation`、`start`、`offset`、`speed`、`loop`；`animation` 接受 clip 名称或序号。内部的 `AssetStream` 不暴露给作者 `api`。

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

`writable` 是浏览器提供的 `WritableStream`，例如 File System Access API 返回的 `FileSystemWritableFileStream`，或下载/OPFS 写入器。渲染在首次读取流时开始；取消、错误和完成都会清理播放器、解码器、临时文件和编码器。

常用选项：`bitrate`、`quantizer`、`videoCodec`、`three`、`onVideoEncoder`、`onAudioEncoder`、`onStorageBackend`、`onStorageFallback`。MP4 使用 `fastStart: 'reserve'`；临时文件优先 OPFS，回退到分页内存。

命令行 `render` 可用 `--quantizer N`（0–51，越小越清晰，默认 20）或 `--bitrate 10M`（目标码率，纯数字 bps 或 `k` / `M` 后缀）覆盖默认编码；两个参数只能二选一。

项目模式的 `render` 使用独立临时页面和自己的 Player，以及导出开始时的 film 快照；不会复用或关闭 Studio 页面。

## 8. 多文件编译与 QA

新项目只提供一个日常检查入口：

```bash
npm run check
```

它依次执行 `tsc --noEmit` 和 `ticktoon compile`。后者递归收集所有本地 `.ts` 模块，执行与 `shot` / `render` 相同的合成流程，但不启动 Chrome。它比渲染一帧便宜，并能发现 TypeScript 不会检查的编译器诊断。

CI 或自定义工具可以直接使用底层 CLI：

```bash
npx ticktoon compile
npx ticktoon compile --out .ticktoon/film.js  # 高级用法：同时写出 film.js.map
```

自定义宿主可以使用更底层的 Node 专用 `compileFilm()`：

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

### 9.1 自定义打光：摄影棚、环境贴图与逐帧灯控

`api.model` 建 layer 时会自动加一盏 `HemisphereLight(0xffffff, 0x202838, 1.8)` 和一盏位于 `(4, 8, 6)` 的 `DirectionalLight(0xffffff, 2.4)`，并按包围盒摆好相机。做产品片这类需要自己控光的场景，可以在 `tick` 里用同一个 layer key 把 layer 取回来改：

- layer key 是 `'__model:' + src`，即 `api.model('assets/glb/car.glb')` 对应 `api.three('__model:assets/glb/car.glb')`；
- 遍历 `layer.scene` 把 `o.isLight` 的节点移除，再加自己的灯；
- `api.renderer` 是所有 3D 层共享的：默认 `NoToneMapping`，可在 `tick` 里设 `toneMapping = api.THREE.ACESFilmicToneMapping` 与 `toneMappingExposure`；
- `scene.environment` + `scene.environmentIntensity` 直接生效；`api.THREE` 里有 `PMREMGenerator`，可以自己搭一个小场景（`MeshBasicMaterial` 面板 + 房间壳）用 `fromScene(scene, sigma, near, far, { size })` 烘成环境贴图，用完后 `dispose()`。这依赖 three 内部在 `fromScene` 结束时恢复 renderer 状态，属于当前实现行为而非引擎契约，升级 three 时需要复核；
- 材质可以按 `material.name` 识别并逐帧改 `emissiveIntensity`（例如让车灯随点火曲线亮灭）。记得首次遍历时把模型自带的强度存下来（如 `m.__base = m.emissiveIntensity`），因为 glTF 的 `KHR_materials_emissive_strength` 会被换算进这个属性；
- layer 首次创建的那一帧，`api.model` 已经用默认灯光画过一次；设好灯光后在同一帧再调一次 `layer.draw(ctx)` 即可用新灯光重新合成。2D 与 3D 的叠加顺序由调用顺序决定。

```ts
// camPos(t) / camLook(t) 是影片自己的机位函数，这里省略
const T: any = api.THREE;
const CAR = 'assets/glb/car.glb';
const LAYER = '__model:' + CAR;
// 模块级常量对象持有跨帧句柄（layer、材质列表）；不要用 let 做模块级可变状态
const STAGE: { layer: any; lit: boolean; head: any[] } = { layer: null, lit: false, head: [] };

function setupStage(): any {
  const layer: any = api.three(LAYER); // 与 api.model 创建的是同一个 layer
  if (STAGE.lit && STAGE.layer === layer) return layer;
  STAGE.layer = layer;
  STAGE.lit = true;
  STAGE.head = [];

  const scene = layer.scene;
  // 1) 去掉 api.model 的默认半球光 + 平行光
  const old: any[] = [];
  scene.traverse((o: any) => { if (o.isLight) old.push(o); });
  for (const o of old) scene.remove(o);
  // 2) 自己的灯
  const key = new T.SpotLight(0xeaf1ff, 150, 46, 0.62, 0.9, 2);
  key.position.set(-4.6, 6.8, 4.6);
  key.target.position.set(0, 0.45, 0.7);
  scene.add(key);
  scene.add(key.target);
  scene.add(new T.HemisphereLight(0x8aa2cc, 0x0a0c12, 0.3));
  // 3) 共享 renderer 的色调映射
  const renderer: any = api.renderer;
  renderer.toneMapping = T.ACESFilmicToneMapping;
  renderer.toneMappingExposure = 0.95;
  // 4) 按材质名收集发光件，记住自带强度（材质可能被多个 mesh 共用，用 Set 去重）
  const seen = new Set<any>();
  scene.traverse((o: any) => {
    if (!o || !o.isMesh) return;
    const mats = Array.isArray(o.material) ? o.material : [o.material];
    for (const m of mats) {
      if (!m || seen.has(m)) continue;
      seen.add(m);
      if (m.name === 'Headlight') {
        m.__base = m.emissiveIntensity;
        STAGE.head.push(m);
      }
    }
  });
  return layer;
}

export function tick(frame: number): void {
  const t = frame / api.fps;
  const strike = 0.5 + 0.5 * Math.sin(t * 3); // 换成自己的灯控曲线
  // 已建好的舞台先改灯，再让 api.model 用新强度画这一帧
  if (STAGE.lit) for (const m of STAGE.head) m.emissiveIntensity = m.__base * strike;
  api.model(CAR, {
    rect: { x: 0, y: 0, width: api.W, height: api.H },
    fov: 30,
    camera: { position: camPos(t), lookAt: camLook(t) },
  });
  if (!STAGE.lit) {
    // 首帧：api.model 已用默认灯光画过一次；建好舞台后同帧重绘
    const layer = setupStage();
    for (const m of STAGE.head) m.emissiveIntensity = m.__base * strike;
    layer.draw(ctx);
  }
}
```

`api.model` 的 `camera` 每帧覆盖 `layer.camera` 的 `position` 与 `lookAt`，所以相机可以完全由影片代码控制；`rect` 与 `fov` 只在 layer 首次创建时生效。宿主注入的 three 为 r180，`GLTFLoader` 支持 `KHR_materials_emissive_strength` / `transmission` / `clearcoat` / `iridescence` / `sheen` / `specular` / `anisotropy` / `volume` / `dispersion` / `ior` / `unlit`，不支持 `KHR_materials_variants`。

## 10. 已知限制

- 同一时刻只支持一个 active 工作台项目；不提供多项目并发编辑隔离。
- 代码合成的 PCM 不保证任意 seek；文件音频支持 seek。
- 页面内导出优先用 File System Access API 流式写盘；不支持时回退为内存 Blob。长片导出仍需要分块写盘。
- SRT/VTT 解析由上游工具负责，不属于引擎。
- 高级 3D interop（受管 render target、深度交错、分层调试）尚未实现。

## 11. 相关文档

- [3.0 更新说明](release-3.0.zh-CN.md)
- [设计与实现](internals.zh-CN.md)
- [协议类型 `protocol.d.ts`](../dist/protocol.d.ts)
- [电影感案例影片](https://github.com/ticktoon/ticktoon.github.io/blob/main/films/cinematic-demo/film.ts)
