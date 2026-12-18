# Ticktoon 设计与实现

[English](internals.md) | **简体中文**

**读者：** Ticktoon 引擎的维护者和贡献者。影片作者不需要读本文——创作契约是随引擎发布的 [`AGENTS.md`](AGENTS.md)，不在每个项目里存副本。

本文记录当前 3.0 实现的结构与关键约束。使用方式见[引擎使用](engine.zh-CN.md)，字段类型以 [`dist/protocol.d.ts`](../dist/protocol.d.ts) 为准。

## 1. 核心边界

Ticktoon 的运行时只有一个影片执行单元：

```text
FilmContext + tick(frame) → 一帧 Canvas + 一个音频块
```

源码可以拆成多个文件和多个 helper 函数，但那是上层源码组织。编译后仍是一份工厂代码，引擎不认识 scene、模块依赖、文件路由或段落生命周期。

三个时间概念必须分清：

- `frame`：唯一的整数帧索引，也是音频块索引；
- `t = frame / fps`：全片绝对秒数；
- `sourceTime`：视频等源素材自己的时间，必须由调用者显式传入，不与全片 `t` 隐式相加。

## 2. 目录

```text
src/
  protocol.ts              Film / Resource / Audio 类型
  runtime/validate.ts      3.0 协议校验与默认值
  film/code-film.ts        工厂实例化、同步 tick、帧级 API、SFX 尝试缓冲
  player.ts                对外 Player、异步 render 调度与串行重试
  runtime/resource-pool.ts 图片/data 原始资源 LRU
  runtime/resources.ts     声明名到 src 的映射与按需读取
  runtime/video-frames.ts  视频 provider 接口
  io/media/                MP4 解码、视频帧 bitmap LRU、音频与编码器
  io/export.ts             浏览器 MP4 导出循环
  compiler/                Node-only TypeScript 打包、QA、source map 定位
workbench/                 项目工作台页面与构建入口
homepage/                  静态官网与演示媒体
showcases/                 可运行的案例影片
templates/                 共享脚手架 + starter/intro 模板覆盖层
```

## 3. 执行模型

`CodeFilm` 构造时只编译工厂。`prepare()` 完成字体加载并调用一次工厂，取得 `tick(frame)`。因此：

- 顶层常量和 helper 不会每帧重建；
- 不存在逐场景 setup / dispose；
- `api.frame/t/random/img/data/video` 通过当前帧号工作，工厂求值期间读取会明确报错；
- 每帧仍由引擎清屏、应用背景并恢复 Canvas 状态；
- `tick` 返回 void，像素写入 `Player.canvas`，不再返回画布或产生第三层拷贝。

帧函数返回 Promise 会报错。所有异步工作只能发生在资源加载、视频解码或 `Player.render()` 的等待阶段。

## 4. 资源与重试

图片和 data 的 `ResourcePool` 以 `kind:src` 为 key：

- 字体常驻；
- 图片和 data 在首次访问时加载；
- `maxBytes` 是软预算，单个大对象允许超限；
- 成功绘制完整帧后才执行 LRU trim；
- 淘汰只移除池的强引用，不立即 `close()` ImageBitmap，因为它可能仍被 Three texture 使用；最终 `dispose()` 才关闭仍在池中的对象；
- `stats()` 暴露 hits、misses、evictions、当前字节和峰值字节。

同步 `tick` 遇到未就绪资源会抛出 `AssetPending`。`Player.renderWithRetry()` 在 tick 外等待 `ready`，然后重试同一帧。渲染队列保证同一 Player 的请求按顺序执行。

片内 SFX 先进入当前尝试的临时列表。只有帧成功、资源 trim 完成后才提交给宿主 sink；失败尝试不会留下音效。

## 5. 视频

`VideoFrameCache` 同时实现 `VideoFrameProvider`，供预览和导出共用：

- 每个 `src` 一个 `Mp4VideoSource`；
- 解码帧按 `(src, sourceTimeUs)` 缓存；
- 每个解码结果复制为独立 `ImageBitmap`，避免 CanvasSink 的复用画布覆盖历史帧；
- 解码器请求按 src 串行化；
- bitmap LRU 有独立字节预算，驱逐时 `close()`；
- 同一个视频可在同一帧的多个图层、多个源时间和多个时间窗中复用。

删除了 `resource.start`、scene binding 和“导出前给每个视频推一帧”的旧路径。实际请求哪个源时间由影片代码决定，miss 后走统一的等待重试。

## 6. Three.js

Three 由宿主注入，所有 layer 共享一个 WebGLRenderer。每个 `ThreeLayer` 有自己的 Scene、PerspectiveCamera 和目标矩形，通过 viewport/scissor 合成到主 Canvas。

当前 geometry/material/texture 由 layer 创建并持有，**不做运行中 GPU LRU 或引用计数**。这与 2.0 的实际行为一致：旧 compositor 也只在整体 dispose 时释放全部 clip，并非离开 scene 就销毁 GPU 资源。3.0 的 layer map 同样活到 `CodeFilm.dispose()`，随后 Player 释放 renderer 并强制丢失共享上下文。

原始 data 字节可以在解析后由 LRU 淘汰；解析后的 GPU 对象不进入该 LRU。若多个 layer 共享同一 GLB 模板，应在影片级缓存中按 `src + parser` 复用并持有到影片结束，而不是在某个 layer dispose 时无条件释放共享 geometry/material。销毁阶段可以按对象身份去重 dispose，紧接着销毁整个 GL context，因此不需要运行时 lease/refcount。

完整的粗粒度资产组背景和状态机说明以 `src/runtime/asset-stream.ts` 的源码注释为准。

已实现与具体 GLB 无关的 `AssetStream` 组状态机：每组提供 `build/dispose` 和粗略 `bytes`，内部 `AssetStream.use(id)` 触发首次构建，miss 复用 `AssetPending` 同帧重试；整帧成功后按高/低水位 LRU 驱逐非当前、非 pinned 组，允许当前工作集超限。`Player.assetStats()` 提供 bytes、peak、builds、evictions。该入口只供编译/Three 适配层内部使用，不是 agent 创作协议。

一行式 `api.model(src)` 已接通：按 src 自动注册 group，内部创建独占 layer，完成取数、GLB/自定义 parser、默认取景、绘制、整组释放和重建。真实 GLB 尚未做浏览器验收；任意绘制代码、程序化 layer 和多模型组合仍不会自动分组。若多个组共享 geometry/material，则应 pin 共享模板或按依赖组统一失效，不能释放仍被其他组使用的对象。

## 7. 音频与导出

`film.audio` 的文件事件在导出时按块读取。`blockSize = 48000 / fps` 必须为整数。帧的绝对时间微秒使用：

```text
timeUs = round(frame × 1_000_000 / fps)
```

而不是累加每帧取整后的时长。

导出直接编码 `Player.canvas`，音频编码为 AAC-LC、48 kHz、立体声、128 kbps。Mediabunny/WebCodecs 负责编码与 MP4 封装，临时文件优先 OPFS，不可用时降级内存。完整全轨 master、旁白 ducking 和生成式配乐不在当前运行时实现中；`audio` 仍是文件事件表。

## 8. 编译器与诊断

`ticktoon/compiler` 使用 esbuild 将虚拟文件系统中的标准 ESM 打成一个 IIFE 工厂，并输出 source map。它不产生 `modules[]` 运行时协议，也不要求引擎依赖 acorn/esbuild。

QA 使用 acorn 与 eslint-scope：

- 全局未定义标识符；
- 外部 npm import 与确定性禁用 API；
- 顶层 `let/var` 可变状态；
- 顶层帧 API；
- 字面量资源声明；
- 入口是否导出 `tick`。

`hostGlobals` 允许上层注入 `TT` 等标识符。source map 中的虚拟命名空间会被规范化为原始相对路径，`locateFilmError()` 沿 `cause` 和调用栈映射回源文件。
