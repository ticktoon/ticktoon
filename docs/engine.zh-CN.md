# Ticktoon 引擎使用

[English](engine.md) | **简体中文**

本文面向在浏览器应用中直接集成 Ticktoon 的开发者。权威字段类型是 [`src/protocol.ts`](../src/protocol.ts)；内部结构见[设计与实现](internals.zh-CN.md)。

## 1. 安装与环境

```bash
npm install ticktoon
```

- 渲染与导出运行在浏览器中，需要 Canvas、WebCodecs；以 Chrome 120+ 为验证基准。
- 从仓库构建需要 Node.js 20+。
- Three.js 不随主入口打包；需要 3D 时由宿主注入。
- `ticktoon/compiler` 是 Node 专用的多文件编译与诊断入口，不进入浏览器运行时。

## 2. 影片模型

一份 `Film` 包含 `width`、`height`、`fps`、`duration`、`code`，以及可选的 `background`、`seed`、`cues`、`resources` 和 `audio`。

没有 scene 列表、场景起点或场景相对时间。全片只有一个绝对帧坐标：

```text
t = frame / fps
```

`code` 是**影片工厂体**，在字体就绪后只求值一次，并必须声明：

```js
function tick(frame) {
  const t = api.t; // 全片绝对秒数
  // 画当前帧
}
```

文件顶层的 `const`、普通函数和设备句柄只建立一次；`api.frame`、`api.t`、随机数、图片/data/视频读取和 `audio.sfx` 只能在帧执行期间使用。不要保存上一帧时间、片段进度或累计模拟状态。

## 3. 播放与寻帧

```ts
import { Player } from 'ticktoon';

const player = new Player(film, { three });
await player.ready; // 校验协议、准备字体、求值一次影片工厂

document.body.append(player.canvas);

// 推荐：自动等待缺失的图片/data/视频，然后重试同一帧
const drawMs = await player.render(216);
await player.renderAt(7.2);

// 底层同步入口：资源已全部就绪时使用
player.tick(216);

player.dispose();
```

`tick(frame)` 是同步、无返回值的底层方法。资源未就绪时会抛出内部等待信号 `AssetPending`，由 `render()` 统一处理；直接调用 `tick()` 的宿主需要自行捕获并等待，再重试同一帧。`render()` 的多个请求按调用顺序串行执行，返回成功绘制的同步耗时，不含资源等待。

`frameAt(seconds)`、`secondsAt(frame)` 用于时间换算。帧号必须是 `[0, totalFrames - 1]` 内的整数。

## 4. 资源

资源在 `resources` 中声明：

```ts
const film = {
  // ...
  resources: [
    { type: 'image', name: 'logo', src: '/assets/logo.png' },
    { type: 'data', name: 'map', src: '/assets/map.json' },
    { type: 'video', name: 'clip', src: '/assets/clip.mp4' },
  ],
};
```

在 `tick` 内直接读取：

```js
const image = api.img('logo');
const bytes = api.data('map');
const videoFrame = api.video('clip', 3.5); // 3.5 是源视频时间，不是全片时间
```

- 图片和 data 在首次使用时加载；字体在 `ready` 前加载并常驻。
- 未就绪不会返回 null，也不会用替代图形兜底；`render()` 会等待后重试。
- `data` 始终是原始 `Uint8Array`，引擎不猜 JSON、CSV、HDR 或 GLB 格式。
- 视频按 `(src, sourceTime)` 共享解码器和解码帧缓存；同一个源可以在多个时间窗、多个图层中复用。
- 图片/data 使用有界 LRU，默认 2 GiB，可通过 `maxBytes` 调整；视频帧缓存默认 512 MiB，可通过 `videoCacheBytes` 调整。
- `player.resourceStats()` 返回 `bytes / peakBytes / hits / misses / evictions`。

## 5. 声音

`film.audio` 是绝对时间线上的音频文件事件：

```ts
{ src: '/audio/voice.mp3', at: 0.5, duration: 12, role: 'narration' }
```

导出时按帧对应的数据块读取并混音。

声音也可以完全由代码写成 PCM。引擎不内置任何声音或音色预设：影片自己生成单声道 `Float32Array`，在 `tick()` 里触发：

```ts
const hit = new Float32Array(48000 * 0.5);
// ...用自己的合成代码填充 hit...
audio.sfx('pcm', { data: hit, rate: 48000, gain: 0.3 });
```

`pcm` 参数：`data`（单声道 `Float32Array`）、`rate`（默认 48000）、`gain`、`pan`（-1..1）、`dur`（秒，默认按缓冲区长度）、`loop`（循环到 `dur`）。引擎负责重采样到 48 kHz、末尾 5ms 淡出、在预览里通过 `createPreviewAudioSink()`（`ticktoon/io`，作为 `Player` 的 `audio` 传入）调度，并把同一份 PCM 按帧切进导出混音。录音等素材属于项目而不是引擎：用 `api.data()` 加载或直接用代码生成。引擎会检测 `audio.sfx(` 调用并自动让导出分配音轨。引擎先记录每次帧尝试产生的 SFX，只有该帧成功后才提交，资源 miss 重试不会重复发声。

音频输出为 AAC-LC、48 kHz、立体声、128 kbps。帧率必须能整除 48000，使每个视频帧对应整数个音频采样块。

## 6. 导出 MP4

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

`writable` 是浏览器宿主提供的 `WritableStream`。完整下载实现见 [`examples/src/main.ts`](../examples/src/main.ts)。`exportFilm()` 在首次读取流时开始渲染，取消、错误和完成都会清理播放器、解码器、临时文件和编码器。

常用选项包括 `bitrate`、`quantizer`、`videoCodec`、`three`、`onVideoEncoder`、`onAudioEncoder`、`onStorageBackend` 和 `onStorageFallback`。MP4 默认使用 `fastStart: 'reserve'`，临时文件优先写入 OPFS，不可用时降级为分页内存。

## 7. 多文件编译与 QA

`compileFilm()` 是 Node 专用入口，把普通 ESM 源文件打成一个影片工厂体，并生成标准 source map：

```ts
import { compileFilm, locateFilmError } from 'ticktoon/compiler';

const result = await compileFilm(files, {
  entry: 'tick.mjs',
  resources: film.resources,
  hostGlobals: ['TT', 'FONTS'],
});

if (!result.ok) {
  console.error(result.diagnostics);
} else {
  film.code = result.code;
  film.sourceMap = result.sourceMap;
}
```

编译器检查语法、未定义标识符、外部 npm import、确定性禁用 API、顶层可变状态、顶层帧访问和字面量资源引用。`locateFilmError(sourceMap, error)` 可把 `new Function` 栈中的 bundle 行列映射回原始文件。

## 8. Three.js

宿主注入 `three` 后，影片可使用 `api.THREE`、`api.renderer` 和 `api.three(key, options)`；WebGLRenderer 会在首次访问 `api.three()`、`api.model()` 或 `api.renderer` 时惰性创建。常规 GLB 可直接用一行式 `api.model('city.glb', options)`：引擎内部管理默认 layer、加载解析、绘制和资源组 LRU，不需要传 `layer`。单片段动画可按全片绝对时间播放：

```js
api.model('hero.glb', {
  animation: 'walk', // clip 名称或索引
  start: 2,          // 全片时间轴上的开始秒数
  offset: 0,
  speed: 1,
  loop: true,
})
```

引擎每帧调用 `mixer.setTime()`，不使用累积 `deltaTime`，因此 seek、同帧重试和 LRU 重建都能恢复同一姿态。第一版只支持单 clip，不含混合、IK 或动画状态机。默认 GLB 解析使用宿主注入的 `THREE.GLTFLoader`，也可通过 `modelParser` 自定义。所有 3D 图层共享一个 WebGLRenderer，通过 viewport/scissor 合成到各自矩形。

`renderer` 的色调映射、阴影和像素比是全片共享设置。图层、相机、geometry 和 material 不应保存“上一帧姿态”；每帧的位置、旋转、uniform 和相机参数都应由绝对时间重新计算。

## 9. 相关文档

- [设计与实现](internals.zh-CN.md)
- [资产组流式加载](asset-streaming.zh-CN.md)
- [引擎 English](engine.md)
- [协议类型 `protocol.ts`](../src/protocol.ts)
- [示例影片](../examples/src/film.ts)
