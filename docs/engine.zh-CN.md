# Ticktoon 引擎使用

[English](engine.md) | **简体中文**

本文面向在自己的浏览器应用中集成 Ticktoon 的开发者，覆盖安装、逐帧渲染、MP4 导出和预览接入。完整字段以[内容协议](spec/v1.0.zh-CN.md)为准；架构与实现细节见[设计与实现](internals.zh-CN.md)。

## 1. 安装与环境

```bash
npm install ticktoon
```

- 实际渲染与导出运行在浏览器中，需要 Canvas 与 WebCodecs；当前以 Chrome 120+ 为验证基准。
- 从仓内源码构建需要 Node.js 20+。
- Three.js 不随主入口打包；只有使用 3D 图层的场景才需要由宿主注入。

如果只想使用完整的 AI 视频创作、配音、字幕和审片工作流，而不是自己集成引擎，请使用 [`ticktoon-skill`](https://github.com/ticktoon/ticktoon-skill)。

## 2. 运行 examples

[`examples`](../examples/) 是独立的示例包，包含一条完整 composition，以及播放、逐帧、拖动时间轴和浏览器内导出 MP4 的实现。

```bash
# 在引擎仓根目录构建 dist
git clone https://github.com/ticktoon/ticktoon.git
cd ticktoon
npm install
npm run build

# 启动示例
cd examples
npm install
npm run dev
```

打开 `http://localhost:5180`。核心文件：

- `examples/src/scenes.ts`：composition、场景代码、图片与字体资源。
- `examples/src/main.ts`：`CanvasCompositor`、播放控制和 `exportComposition` 的完整调用。

## 3. composition 模型

一份 composition 的顶层结构包括 `width`、`height`、`fps`、`duration`、`scenes` 和可选的 `audio`。

- `scenes` 是有序、连续的满幅场景序列；每场使用场景相对时间，时长之和必须等于 composition 总时长。
- `audio` 是绝对时间线上的扁平事件列表，不按场景切分。
- 图片、字体、视频帧和原始数据文件通过场景的 `resources` 声明，在帧函数中按名称同步读取。数据以字节形式到达，引擎不解析。
- 字幕、标题和其他叠加内容由上层编译进场景，不是额外的运行时轨道或图层类型。

完整类型、资源字段和预览协议见 [Protocol v1.0](spec/v1.0.zh-CN.md)。

## 4. 逐帧渲染

```ts
import { CanvasCompositor } from 'ticktoon';

const compositor = new CanvasCompositor(composition);
await compositor.ready; // 校验并预加载场景资源

document.body.append(compositor.canvas);
const frame = compositor.tick(3.25); // 同步绘制 3.25 秒处的画面

// 不再需要预览时：
compositor.dispose();
```

注意：

- 调用 `tick(t)` 前必须等待 `compositor.ready`。
- 每次 `tick(t)` 重绘同一个 Canvas；返回值就是该 Canvas，需要保留历史帧时应自行复制。
- 时间 `t` 是 composition 的绝对时间，不是场景相对时间。
- Three 注入、视频帧源、渲染比例和 canvas 工厂等选项见 [`CanvasCompositorOptions`](../src/compositor/canvas-compositor.ts)。

## 5. 导出 MP4

```ts
import { exportComposition } from 'ticktoon/io';

const stream = await exportComposition(composition, {
  quantizer: 20,
  onProgress: (progress) => console.log(progress),
});

// stream 是 ReadableStream<Uint8Array>，writable 由宿主提供：
await stream.pipeTo(writable);
```

`writable` 是浏览器宿主提供的 Web `WritableStream`，可以来自文件保存、上传或其他输出目标。完整的浏览器下载实现见 [`examples/src/main.ts`](../examples/src/main.ts)。

`exportComposition()` 创建独立导出会话并返回 MP4 字节流；首次读取时开始逐帧渲染。完成、取消和错误都会进入清理路径。完整选项见 [`ExportOptions`](../src/io/export.ts)。

## 6. 编码、存储与诊断

常用导出选项：

- `quantizer`：默认 `20`，优先保证画质，码率随画面复杂度变化。
- `bitrate`：只传 `bitrate` 时使用码率模式；同时传 `quantizer` 与 `bitrate` 时，后者仅在 QP 不可用时回退。
- `quantizer: null`：强制自动码率模式。
- `videoCodec`：可指定完整 codec 字符串；HEVC、VP9、AV1 是否可用取决于浏览器。
- `onProgress`：导出进度。
- `onFrame`：当前时间与单帧绘制耗时。
- `onVideoEncoder` / `onAudioEncoder`：实际视频与音频编码后端。
- `onStorageBackend` / `onStorageFallback`：临时存储后端及降级原因。

音频统一输出 AAC-LC、48 kHz、立体声、128 kbps。原生 `AudioEncoder` 不可用时，会按需加载 WASM 编码后端；不会调用外部 FFmpeg CLI，也不会在导出后转码。

MP4 默认使用 `fastStart: 'reserve'`，临时文件优先写入 OPFS；不可用时降级为分页内存。配额或未知 I/O 错误会使导出失败，而不是静默占用更多内存。导出前会校验 composition，非法输入直接报错。

编码参数、OPFS、清理策略和内部模块的详细设计见[设计与实现](internals.zh-CN.md)。

## 7. 编写场景代码

场景代码通过 `ctx` 绘制，通过 `api.t` 获取场景相对时间，并按名称读取已声明资源：

- `api.img(name)` —— 解码好的图片。
- `api.video(name)` —— 视频资源在当前场景时间上的解码帧。
- `api.data(name)` —— 原始 `Uint8Array`。引擎不解码、不解析、不猜格式：GLB、HDR、CSV、JSON 都以同一种方式到达。把字节变成能用的东西是场景代码自己的事，例如 `new TextDecoder().decode(api.data('map'))`。

基本约束：

- 所有画面状态由时间推导；不要使用 `Date.now()`、自主动画循环或帧间可变历史。
- 随机效果使用带种子的 `api.rng()`，不要在帧内调用无种子随机源。
- 不要在 `tick()` 中发起网络请求、播放音频或返回 Promise。
- 3D 场景声明 `needs: ['three']`，通过 `api.three()` 创建图层；具体注入和写法见[场景编写](scene.zh-CN.md)。

### 3D 与 renderer

声明 `needs: ['three']` 的场景会拿到 `api.THREE`（Three 核心命名空间，不含 addons）和 `api.three(options)`，后者创建的图层合成进同一帧；同时还会拿到 `api.renderer`，也就是整份 composition 唯一的那台 `WebGLRenderer`。

这台 renderer 是共享的：一个实例服务所有 3D 图层和所有场景，所以 `toneMapping`、`toneMappingExposure`、`shadowMap.enabled`、`setPixelRatio` 这类赋值对之后画的所有内容都生效。把它们当成整片设置，不要当成单场状态；想知道某场实际花了多少，读 `api.renderer.info`。场景没有声明 `needs: ['three']` 时，`api.renderer` 是 `undefined`。

### Blender 做的资产

Blender 建好的模型导出为 `.glb`，它是二进制容器：用 `type: 'data'` 声明，用 `api.data()` 读出，在 setup 阶段自己解析。贴图更适合单独当 `image` 资源引入——能跨场景复用，也少一条解码路径。引擎只负责搬字节，把网格变成几何体是场景代码的事。

## 8. 接入预览与审片

预览界面位于 `preview/`，构建后随包发布，由上层宿主托管。预览与导出共用合成器和 `tick(t)`，但预览本身只读，不写回 composition 或场景代码。

面板提供 `capture(t?)` 和 `clipsAt(t)` 等查询；画笔批注、命中测试和修改请求由上层实现。完整宿主接入、消息协议和最小示例见 [Protocol 第 9 节](spec/v1.0.zh-CN.md#9-渲染与预览)。

## 9. 相关文档

- [场景编写](scene.zh-CN.md)：执行模型、坐标、随机、Cue、Three、实拍素材与自查清单。
- [Protocol v1.0](spec/v1.0.zh-CN.md)：composition、场景资源和预览接入的正式契约。
- [设计与实现](internals.zh-CN.md)：架构演进、资源缓存、WebGL、媒体 I/O、编码与存储细节。
