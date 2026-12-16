# Ticktoon 3.0 更新说明

**状态：** `3.0.0-beta.5`，npm `next` 标签上的预发布版本，协议版本 `3.0`。在 3.0 正式提升前，`latest` 仍是 2.x。

**读者：** 评估 3.0 或从 2.x 升级的用户。这是版本变更说明，不是创作指南或 API 手册；写影片看项目里的 `AGENTS.md`，查 API 看[引擎使用](engine.zh-CN.md)。

Ticktoon 3.0 是一次破坏性重写：移除 scene 和场景生命周期，运行时收敛到一条绝对时间线，作者入口变成 TypeScript 项目 + 引擎自带工作台。

## 主要变化

### 项目模式：一个文件夹就是一部影片

```bash
npx ticktoon@next init my-film
npx ticktoon@next workbench ./my-film
```

项目结构：

```text
my-film/
  film.ts
  ticktoon.json
  timeline.json
  assets/
  tsconfig.json
  AGENTS.md
```

不需要 bundler、dev server、手写页面或页面约定。CLI 自带 loopback 宿主，提供编译后的 film 和项目资源。

`init [dir]` 默认初始化当前目录；非空且不是 Ticktoon 项目的目录会被拒绝。`workbench [dir]` 接受可选项目路径，其他项目命令可用 `--project <dir>`。

### 工作台

`npx ticktoon workbench` 在宿主浏览器的**普通标签页**中打开项目工作台：

- 播放、暂停、逐帧、seek、帧号/时间；
- 音频与字幕时间轴标记，点击轨道直接 seek；
- 页面内保存当前帧、导出 MP4；
- 画笔圈注、描述和截图，写入 `.ticktoon/annotations.json`，供 Agent 读取；
- 改完代码后显式 `reload`，不监听项目文件；
- 文件音频和程序化 PCM 试听；
- 编译失败保留上一帧、播放位置和完整诊断；
- `shot`、`sheet`、`render` 复用同一个页面，不再有独立 preview/export 页面。

工作台复用单例宿主浏览器，同一时刻只允许一个 active 项目。默认前台运行，`--detach` 可后台启动；打开另一个项目会停止旧编辑器服务。

### 只写 TypeScript

作者源码只支持 TypeScript：

- `film.ts` 和本地模块都用 `.ts`；
- `*.d.ts` 只用于声明，不参与打包；
- `.js`、`.mjs`、`.mts`、`.cjs` 源码或 import 会被拒绝，并给出改名修复；
- 运行时仍只接收一个 JavaScript `code` 字符串，TypeScript 在帧执行时零成本。

新项目的 `npm run check` 依次运行 `tsc --noEmit` 和 `ticktoon compile`；后者不启动浏览器，执行多文件合成和项目诊断。需要调试时，`ticktoon compile --out <file>` 也可以输出合成 JS 和 source map。

### 资源

项目资源放在 `assets/`，由 `/assets/*` 同源提供。图片、字体、视频、data、音频、模型使用同一套项目相对路径。

```ts
api.image('logo');                 // 已声明的 image 资源
api.data('map');                   // 原始字节
api.video('clip', 3.5);            // 源视频 3.5 秒处的帧
api.model('assets/city.glb');      // 一行式受管 GLB
```

`api.img` 已改名为 `api.image`。内部 asset group 句柄不再出现在作者 `api` 上。

### 时间轴：文件音频与字幕

`ticktoon.json` 引用项目时间轴：

```json
"timeline": "timeline.json"
```

```json
{
  "audio": [
    { "src": "assets/bgm.mp3", "at": 0, "role": "bgm", "volume": 0.4 },
    { "src": "assets/voice.mp3", "at": 1.2, "duration": 3.1, "role": "narration" }
  ],
  "cues": [
    { "text": "第一句字幕", "start": 1.2, "end": 3.4 }
  ]
}
```

- 文件音频是时间轴声明，支持 seek；
- `cues` 通过 `api.cues` 读取，`chars` 可省略；
- `audio.sfx('pcm', …)` 继续用于帧触发的合成声音。

### 渲染

- 一个 `tick(frame)` 画完整片；frame 是唯一时间输入；
- Canvas 2D 与 Three.js 图层可以在同一帧混用；
- `api.model()` 负责 GLB 加载、动画、变换和整组释放；
- 图片、data、视频帧和模型组使用有界缓存 / 粗粒度资源组，不随片长无限增长。

### 宿主浏览器

- 一个 headed 宿主浏览器跨命令复用，冷启动只付一次；
- headed 模式使用真实 GPU；`--headless` 只用于 CI/无显示环境；
- headed/headless 模式不一致会明确报错，不再静默复用；
- 项目截图默认写到 `<项目根>/.ticktoon/shots`，导出默认写到 `<项目根>/.ticktoon/exports`。

## 从 2.x 迁移

- **scene 概念已删除。** 没有 scene 列表、场景起点、场景相对时间、`scene.setup` 或 `api.cache`；运行时只有一条绝对 `tick(frame)`。
- **不再接受 JavaScript 影片源码。** 把源码改名为 `.ts` 并更新 import。
- **`api.img` → `api.image`。**
- **`api.assets` 不是作者 API。** 模型使用 `api.model`。
- **preview 被工作台取代。** 审片入口是 `npx ticktoon workbench`。
- **项目资源必须在 `assets/` 下。** 本地 `src` 必须写成 `assets/...`；绝对远程 URL 仍可用。
- **旧 ticktoon-skill 的 preview/lab 工作流已退役。** 未来若要重做，应是依赖引擎和工作台的轻量层。
- **需要 Node 22+ 和 Chrome。**

## 已知限制

- `tick()` 内触发的程序化 PCM 顺序播放正确，但任意 seek 可能漏掉更早的触发；`timeline.json` 的文件音频支持 seek。
- 同一时刻只支持一个 active 工作台项目；不提供多项目并发编辑隔离。
- 页面内导出优先使用 File System Access API 流式写盘；不支持时回退为页面内存中的 Blob。长片导出仍需要分块写盘。
- SRT/VTT 字幕解析不在引擎内，应由上游工具转换成 `timeline.cues`。
- 高级 3D 能力（受管 render target、深度交错、分层调试）尚未实现。
- 真实 GLB 的覆盖仍以示例资产为主。

## 文档

- [引擎使用](engine.zh-CN.md) · [English](engine.md)
- [设计与实现](internals.zh-CN.md) · [English](internals.md)
- [协议类型](../dist/protocol.d.ts)
