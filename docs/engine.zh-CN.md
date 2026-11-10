# Ticktoon 引擎说明

[English](engine.md) | **简体中文**

## 1. 简介

Ticktoon 是面向 AI 的视频渲染引擎。遵循三条核心原则：

* **轻量** —— 不依赖 FFmpeg、无平台二进制，一个浏览器环境就行。
* **纯粹** —— 引擎只负责「输入时间，输出帧」；风格包、配音、成片工作流都在上层，预览 Studio 只是这套协议之上的查看器（见第 8 节）。
* **高效** —— 每帧一次调用，渲染结果直接进编码器：没有截图、进程跳转、中间转码，导出耗时主要就是编码耗时。

## 2. 背景：三次架构变迁

* **1.0 人工视频剪辑工具。** 类剪映多轨编辑器，支持一键做同款、人工二次剪辑；面向人使用，没有 Agent 能力。时间轴适合人工拖拽，但并不适合 AI 自主编排画面。
* **2.0 模板 + Agent 模板工作流。** 新增 AI 组件编排，不再只是简单填充模板。痛点随之凸显：多轨道、多组件带来复杂的时空约束，位置、大小、图层重叠等视觉布局问题很难稳定处理；创造力被模板体系锁死，每一种新样式都需要人工开发，产品上限就是模板库。
* **3.0 面向 AI 的渲染引擎。** 轨道与 Clip 抽象整体收敛为一条有序的场景序列，协议大幅收窄，降低 AI 的认知负担。AI 直接编写场景代码，相同输入总能得到一致画面；编排逻辑、风格包、模板全部上移至 Skill 层，不再属于引擎原语。

主线：逐步剥离以人为中心的交互模型，由 AI 编写画面代码，引擎输出视频。

## 3. 目录结构

```
ticktoon/
├── src/            引擎源码
│   ├── clip/       场景帧生命周期、Canvas 场景、Three 图层
│   ├── compositor/ 合成器：按场景顺序合成，持有全片唯一的 WebGLRenderer
│   ├── runtime/    协议校验、资源预加载、确定性工具
│   ├── io/         导出与媒体 I/O，编解码器只出现在这一层
│   ├── protocol.ts 协议类型
│   └── index.ts    包入口
├── preview/        预览与审片界面（原生 ESM，随包发布）
├── examples/       示例项目（仓内独立包）
├── assets/         素材：logo、演示片、字体
├── scripts/        构建脚本
└── docs/           文档与协议规范
```

几个入口：

- [协议规范](spec/v1.0.zh-CN.md)——composition、场景 API 与预览接入契约
- [场景编写](scene.zh-CN.md)——执行模型、坐标、随机与常见破坏可复现性的写法

## 4. 与其他工具的区别

Remotion、HyperFrames 和 Ticktoon 面向不同的创作模型与工作流。本节只表达架构差异，实现会随版本演进，请以各项目最新官方文档为准。

| | Remotion | HyperFrames | Ticktoon |
|---|---|---|---|
| 场景模型 | React 组件树 | HTML + CSS | Canvas 场景代码 |
| 主要预览方式 | Player 与 React 运行时 | Studio | 与导出相同的 `tick(t)` |
| 导出路径 | 默认无头 Chromium 逐帧截图 + FFmpeg；4.0.491 起提供浏览器内 WebCodecs | 无头 Chromium 逐帧截图 + FFmpeg | 同一个 `tick(t)` + WebCodecs |
| 按操作系统的外部产物 | 每个架构一个 compositor 包 | FFmpeg 二进制 | 无 |

Remotion 和 Ticktoon 都可以使用 WebCodecs，但场景输入不同：Remotion 渲染 React/DOM 场景模型，Ticktoon 输出 Canvas 像素。Ticktoon 的预览和导出调用同一个 `tick(t)`，在其 Canvas 场景契约内减少预览与导出产生渲染分歧的机会。


## 5. 模型：场景与音频

整份协议只有两个顶层结构。

| 结构 | 顺序 | 规则 |
|---|---|---|
| `scenes` | 有序、连续 | 每场都按场景相对时间画满整帧；时长之和必须等于 composition 时长 |
| `audio` | 无序 | 绝对时间线上的扁平事件表；重叠就在混音器里求和 |

没有轨道。轨道存在的意义是表达叠放，而画面和声音都没有叠放可言：画面是一条"后画的盖住先画的"序列，声音是一个和。标题、字幕、贴纸这类叠加内容，编译进显示它的那一个场景，而不是变成运行时的图层类型。

场景不带绝对起点。合成器按数组顺序累加起点，所以改一场的时长，不会在别处留下空隙或重叠，也不需要作者心算时间。

实拍素材是场景资源，不是时间轴对象。场景声明 `{ type: 'video', name, src, start }`，`api.video(name)` 返回当前帧（`CanvasImageSource`），位置、裁切、遮罩、3D 贴图全部由场景决定。宿主仍然异步解码、在 `tick` 之前发布这一帧；视频依旧没有声音，声音属于音频事件表。

音频刻意不做成资源。资源的定义是"场景代码能在 `tick` 里同步读到的东西"，而没有任何一帧读音频。混音器需要全片视角才能做闪避和限幅，按场景切分的声明给不了这个视角。反过来，视频能进资源，正因为场景确实要读它的帧。

资源加载是懒的、有缓存的。首帧之前只准备开场那一场，后面的场景边到边加载，宿主可以在播放期间预取下一场。缓存按素材源去重，会话期间不淘汰，所以拖动时间轴回到任何一场都是零等待，而内存由片子规模决定，不随播放位置增长。

## 6. 渲染实现

### 2D：Canvas 2D

这是场景的默认渲染方式。场景拿到 Canvas 上下文，根据当前 `api.t` 绘制这一帧。图表、文字、转场、信息图都走这里。

整条序列共用一张场景画布。确定性要求每帧从零重画，合成器又在同一次 `tick` 内把结果拷进输出画布，所以场景没有理由各持一张。1920×1080 按导出链路的 2 倍渲染比例算，单张约 33MB；二十场各持一张就是 660MB 起步，共用则只有一次分配，其余只剩输出画布和 3D 上下文。

### 3D 与 GL：按需加载 Three.js

Three.js 不打包进引擎主包。只有场景显式声明 `needs: ['three']`，宿主才注入它。3D 区域是 Canvas 场景里的一个图层：`api.three({ rect })` 在初始化时跑一次，返回 scene、一台宽高比取自 rect 的相机，以及一个 `draw(ctx)`——它按画序把结果合成到那块矩形里。

场景级没有渲染器选择。需要 3D 的场景仍然是 Canvas 场景，3D 只是它的元素。2D 与 3D 混排不需要额外轨道，也不需要跨轨道的坐标协商，只需要一个调用顺序：在 `draw(ctx)` 之前画的在下面，之后画的在上面。

新增渲染能力有一个门槛：如果现有能力能搞定，就不加新概念。普通 2D 用 Canvas；需要 GL，就在场景里放 3D 图层。自定义着色器直接用 Three 的材质，也可以拿到底层 WebGL context。未来 WebGPU 同样复用 Three 的渲染入口，不会单独新增一套。

粒子按需选择：少量精灵、图标动画用 Canvas 2D；量大、需要发光或者叠加特效，交给 Three 的 `Points`；复杂粒子效果用着色器。Three 也不一定用来做写实 3D：正交相机 + 平面 + shader，就可以实现流光、故障这类 GL 特效。

### WebGL 的上下文限制

Chrome 对页面内 WebGL 上下文数量有限制，超过16个（Android更少，仅8个）会被强行回收，创建和释放开销都不小。 Ticktoon 的解决方案是：整个合成器共用唯一一个 `WebGLRenderer`，每个 3D 图层通过 viewport 和 scissor 渲染进它。图层只持有自己的场景、相机和资源；销毁时先释放图层资源，再统一释放上下文。这样一个场景里放多少个 3D 面板都不会碰到浏览器上限。场景拿不到 renderer 实例，避免跨片段互相污染状态。


### 场景契约

- **时间驱动**：所有画面状态必须由 `api.t` 计算得出，禁止依赖系统时钟、自主启动渲染循环；保证同一套输入，每一次渲染结果一致。
- **可复现随机**：随机效果统一使用带种子的 `api.rng()`，不直接调用无种子随机函数，否则会导致预览和导出的视频不一致。生成器每帧从场景种子重新开始，因此随机值是实体的固定属性，运动必须由 `api.t` 推导。
- **资源声明与预加载**：图片、字体和视频帧在场景的 `resources` 中声明。进入某场之前，引擎完成这一场的加载：图片解码、字体注册；后面的场景边到边加载，也可以提前预取。场景代码按名称同步取用资源，无需处理加载竞态；资源名在单个场景内唯一。加载失败携带场景 id 与资源名抛出异常；销毁阶段统一释放：关闭 ImageBitmap、注销字体。

### SDK：逐帧渲染

```ts
import { CanvasCompositor } from 'ticktoon';

const compositor = new CanvasCompositor(composition);
await compositor.ready;                 // 校验并预加载场景资源
document.body.append(compositor.canvas);
compositor.tick(3.25);                  // 同步绘制指定帧

// 不再需要预览时：
compositor.dispose();
```

构造函数会校验 composition 并启动资源预加载；必须等待 `ready` 后才能调用 `tick(t)`。每次 `tick` 都重绘同一个 `compositor.canvas`，需要保留历史帧时应自行复制。Three、视频帧源、渲染比例和 canvas 工厂等选项以 [`CanvasCompositorOptions`](../src/compositor/canvas-compositor.ts) 为准。

## 7. 导出实现

导出全程跑在浏览器里：WebCodecs 负责编码，Mediabunny 封装 MP4。不需要 FFmpeg，也没有额外转码。预览看到的帧，就是送入编码器的帧。

### SDK：导出 MP4

```ts
import { exportComposition } from 'ticktoon/io';

const stream = await exportComposition(composition, {
  quantizer: 20,
  onProgress: (progress) => console.log(progress),
});

// stream 是 ReadableStream<Uint8Array>，writable 由宿主提供：
await stream.pipeTo(writable);
```

`exportComposition()` 创建一个独立导出会话并返回 MP4 字节流；首次读取时开始逐帧渲染，完成、取消或出错都会进入对应清理路径。码率、QP、codec、Three 注入和诊断回调等完整选项以 [`ExportOptions`](../src/io/export.ts) 为准。

### I/O 边界与导出会话

只有 `src/io/` 可以使用浏览器编解码器、codec 实现、muxer 和媒体解码器。导出器创建自己的合成器，在同步 `tick(t)` 前异步解码当前视频帧，按场景顺序合成画面，按绝对时间混合 PCM，并等待 Mediabunny 的编码与写入背压。预览使用浏览器 media element 做墙钟同步，导出使用确定性媒体源，两者不共享第二套时间线。场景资源的加载钩子位于 `runtime/resources.ts`，但场景在帧求值期间仍不能发起网络请求或播放音频。

`src/io/media/` 内部按职责拆分：MP4 解复用与视频解码、音频 PCM 读取、多源混音、MP4 编码与顺序输出、OPFS/分页内存临时文件。Mediabunny 负责编码队列、关键帧、包顺序和 muxing；两种存储后端都支持定位写入，最终按 1 MiB 顺序读取，不构造完整连续的 MP4 `ArrayBuffer`。

### 编码底座：Mediabunny

Mediabunny 是基于 WebCodecs 的 TS / WASM 媒体库，负责编码器配置和 MP4 封装。引擎只做两件事：把 `tick(t)` 产出的帧喂给视频编码器，混音后的 PCM 送入音频编码器。容器、分块、moov 这些底层细节全部交给它。选择它，也是为了保持引擎的初衷：纯前端依赖，没有平台二进制。

默认视频编码是 AVC。我们不硬写死 profile 和 level，交给浏览器和 Mediabunny 协商，避免默认落到质量偏弱的 Baseline；如果有需要，可以手动指定完整编码字符串，HEVC、VP9、AV1 都支持。

### 默认按质量编码，码率只是兜底

默认使用量化参数 20，优先保证画质，码率随画面自动浮动。静态讲解画面自动省流量，运动多的地方自动拉高码率。固定码率很难兼顾：简单画面浪费体积，复杂画面容易把文字压糊。WebCodecs QP 不等同于 x264 CRF。

只传 `bitrate` 时选择体积优先的码率模式；同时传 `quantizer` 和 `bitrate` 时，后者仅作为 QP 不可用时的回退；`quantizer: null` 强制自动码率模式；`videoCodec` 可提供完整 codec 字符串。回退码率为 `max(1 Mbps, round(width * height * fps * 0.1))`，不是 QP 模式的体积上限。实际编码路径通过 `onVideoEncoder` 报告。

### 音频：固定 AAC-LC，只换编码器后端

音频统一输出 AAC-LC，48 kHz、立体声、128 kbps。引擎先验证原生 `AudioEncoder` 的精确配置；不可用时动态加载 `@mediabunny/aac-encoder` 的 FFmpeg/libavcodec WASM 编码器，并先验证可编码性再渲染。原生与 WASM 后端通过 `onAudioEncoder` 分别报告，原生路径不会加载 WASM chunk。

不会降级为 Opus，也不调用外部 FFmpeg CLI 或做导出后转码。编码后端可以变化，输出 codec 始终保持 AAC-LC。

### 容器与临时存储

MP4 使用 `fastStart: 'reserve'` 提前预留 moov，优先写入 OPFS。只有 API 缺失、明确不支持或安全/权限限制才降级为 1 MiB 分页内存；配额和未知 I/O 错误会使导出失败，不会悄悄增加内存占用。`onStorageBackend` 报告实际后端，`onStorageFallback` 区分 `api-missing / unsupported / security-restricted`。内存回退只保证功能兼容，不代表长视频内存保证。

每个页面会在空闲时尝试清理超过 24 小时且时间戳有效的 Ticktoon 自有 OPFS 文件，不阻塞导出，也不触碰新文件、外部文件或未知时间戳条目。完成、取消和出错仍会立即显式清理输入暂存、输出文件、解码器和 canvas。

### 可观测性

导出提供一组回调：进度、单帧绘制耗时、视频编码器信息、音频后端、存储后端以及降级原因。出问题的时候，可以定位到具体环节，而不是只能拿到一个模糊的坏视频。`frame-diagnostics.ts` 还提供可选的原始像素哈希与持久抓帧，不属于默认交付路径。

导出之前还会跑一遍协议校验，如果 composition 本身非法，直接报错，不会生成损坏视频。

## 8. 预览与审片

预览是引擎核心能力，源码位于 `preview/`，构建后随 `dist/` 发布，由上层 skill 托管。预览与导出共用合成器和 `tick(t)`，不存在第二套渲染路径。

预览只读，不写回 composition 或场景代码。面板提供 `capture(t?)` 和 `clipsAt(t)` 查询；画笔批注、命中测试和修改请求由 skill 实现。修改 authoring 输入并重新编译后，预览自动重载并保留播放位置。完整接入协议与代码示例见[规范第 9 节](spec/v1.0.zh-CN.md#9-渲染与预览)。

## 9. 上层：ticktoon-skill

引擎只回答：在时刻 `t`，画面应该是什么样子。到此为止。风格包、TTS、词级字幕、完整成片工作流，全部放在姊妹仓 `ticktoon-skill`。它负责把 AI 的结构化输出编译成符合协议的 composition，字幕这类叠加内容就在编译阶段注入对应场景；同时启动服务托管预览，驱动导出。

这样引擎保持纯粹：只负责渲染、导出、预览协议，完整业务工作流交给上层。