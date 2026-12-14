<div align="center">
  <picture>
    <source media="(prefers-color-scheme: dark)" srcset="https://raw.githubusercontent.com/ticktoon/ticktoon/main/assets/ticktoon_logo.png">
    <img src="https://raw.githubusercontent.com/ticktoon/ticktoon/main/assets/ticktoon_logo_dark_text.png" alt="Ticktoon" width="640">
  </picture>

  <p><strong>Canvas 原生视频，浏览器内直接编码。</strong></p>

  <p>
    <a href="https://www.typescriptlang.org/"><img alt="TypeScript" src="https://img.shields.io/badge/TypeScript-5.9-3178C6?style=flat-square&amp;logo=typescript&amp;logoColor=white"></a>
    <a href="https://developer.mozilla.org/en-US/docs/Web/API/WebCodecs_API"><img alt="Canvas 和 WebCodecs" src="https://img.shields.io/badge/Canvas%20%2B%20WebCodecs-browser-08A9E6?style=flat-square"></a>
    <a href="https://www.google.com/chrome/"><img alt="适用平台：Chrome" src="https://img.shields.io/badge/Platform-Chrome-263238?style=flat-square&amp;logo=googlechrome&amp;logoColor=white"></a>
    <a href="https://github.com/ticktoon/ticktoon/stargazers"><img alt="GitHub Stars" src="https://img.shields.io/github/stars/ticktoon/ticktoon?style=flat-square&amp;logo=github&amp;label=Stars"></a>
    <a href="https://github.com/ticktoon/ticktoon/blob/main/LICENSE"><img alt="许可证：Apache-2.0" src="https://img.shields.io/badge/License-Apache--2.0-27C9A5?style=flat-square"></a>
  </p>

  <p><a href="https://github.com/ticktoon/ticktoon/blob/main/README.md">English</a> · <strong>简体中文</strong></p>
</div>

**Ticktoon 是面向 AI 创作的 Canvas 原生视频渲染引擎。**

一条绝对时间线，一个 `tick(frame)`。Ticktoon 将 Canvas 帧直接送入编码器，并在浏览器内导出 MP4 视频。

Ticktoon 适合用代码创作视频，也适合需要逐帧控制画面、让预览与导出共用同一渲染路径的浏览器应用。

<p align="center">
  <a href="https://ticktoon.github.io/ticktoon/examples/"><img alt="打开在线体验" src="https://img.shields.io/badge/%E5%9C%A8%E7%BA%BF%E4%BD%93%E9%AA%8C-%E7%AB%8B%E5%8D%B3%E6%89%93%E5%BC%80-27C9A5?style=for-the-badge&amp;logo=googlechrome&amp;logoColor=white" height="32"></a>
</p>

**示例** —— 预览、逐帧检查、导出 MP4，并直接查看完整的影片代码（[examples 源码](https://github.com/ticktoon/ticktoon/tree/main/examples)）：

![Ticktoon 示例：视频预览、播放控制与影片源码](https://raw.githubusercontent.com/ticktoon/ticktoon/main/assets/example_snapshot.jpg)

## 快速开始

```bash
npx ticktoon@next my-film     # 3.0 预发布：生成包含 film.ts、ticktoon.json、timeline.json、AGENTS.md 的项目目录
cd my-film
npx ticktoon workbench        # 播放、跳转、逐帧查看、热重载
npx ticktoon shot 1.2 4.6     # 将指定帧输出为 PNG
npx ticktoon render           # 导出 MP4
```

需要 Node 22+ 和 Chrome。一部影片就是一个函数 —— `export function tick(frame)`；CLI 自带渲染页面和本地回环服务，无需配置 bundler、开发服务器或页面入口约定。`AGENTS.md` 是 agent 在编写影片前阅读的创作契约。

## 能做什么

**画面就是绝对时间函数画出的 Canvas 帧。** 影片工厂只求值一次，之后每帧调用 `tick(frame)`，在同一张 Canvas 上绘制并返回。可以用 helper 函数按图层或行为组织代码，但它们共享同一个全局 `api.t`；没有场景局部时钟，也没有 setup/dispose 生命周期。

**需要立体感？加一个 3D 图层。** 注入 three.js，通过 `api.three(key)` 创建图层，并根据绝对时间更新相机、对象和 uniform。所有图层共用一个 WebGLRenderer，并合成到 2D Canvas 视频流中。

**资源在帧代码中同步读取。** 在 `tick` 内按名称读取图片、原始数据和解码后的视频帧。资源缺失时，引擎在同步帧路径之外加载资源，然后重试同一帧；有界缓存让任意跳转切实可行。

**各层级结构保持一致** —— 一个上下文、一个全局帧坐标，以及普通绘制函数。文件组织、import 和分派都属于源码层职责，运行时始终是一个简单的执行单元。

## 核心优势

- **轻量** —— 不依赖外部 FFmpeg 或平台专属 compositor 二进制；具备 Canvas 与 WebCodecs 的浏览器环境即可。
- **专注** —— 引擎只负责把时间转换为帧；风格包、配音和成片工作流位于上层，工作台是同一协议之上的查看与审阅界面。
- **高效** —— 每帧只调用一次，渲染结果直接进入编码器：没有 DOM / 页面截图、进程跳转或中间转码，导出耗时主要就是编码耗时。

## 与其他工具的区别

| | 创作模型 | 进入编码器前的路径 |
|---|---|---|
| **Remotion** | React / DOM | 页面截图，或将 DOM 重绘到 Canvas 后编码 |
| **HyperFrames** | HTML / CSS | 逐帧截图后编码 |
| **Ticktoon** | 单部影片，绝对时间的 Canvas 代码 | `tick(frame)` 直接产生 Canvas 帧并送入编码 |

## 文档

- **3.0 更新说明：** [English](https://github.com/ticktoon/ticktoon/blob/main/docs/release-3.0.md) · [简体中文](https://github.com/ticktoon/ticktoon/blob/main/docs/release-3.0.zh-CN.md)
- **引擎使用与安装：** [English](https://github.com/ticktoon/ticktoon/blob/main/docs/engine.md) · [简体中文](https://github.com/ticktoon/ticktoon/blob/main/docs/engine.zh-CN.md)
- **内部实现与资源模型：** [English](https://github.com/ticktoon/ticktoon/blob/main/docs/internals.md) · [简体中文](https://github.com/ticktoon/ticktoon/blob/main/docs/internals.zh-CN.md)
- **协议类型：** [`src/protocol.ts`](src/protocol.ts)（仓库源码；npm 包内为 `dist/protocol.d.ts`）
- **多文件编译器与 source map 诊断：** `ticktoon/compiler`

**Ticktoon 3.0 当前通过 `next` 标签提供预发布版本。** 协议版本为 `3.0`，加载时校验。引擎仍专注于 Canvas 渲染内核；风格包、配音、字幕和成片工作流属于更上层的职责。

本包提供用于预览、截帧和导出的项目工作台。风格包、配音、字幕和成片工作流不包含在本包中；未来若增加创作层，也应保持轻量，并基于 `ticktoon` API 及其工作台构建。

## 许可证

Ticktoon 源码采用 Apache-2.0，见 [`LICENSE`](https://github.com/ticktoon/ticktoon/blob/main/LICENSE) 和 [`NOTICE`](https://github.com/ticktoon/ticktoon/blob/main/NOTICE)。商用、闭源衍生和打包进自己的产品均可，无需另行申请软件许可。第三方组件保留各自许可证，记录在 [`THIRD_PARTY_LICENSES.md`](https://github.com/ticktoon/ticktoon/blob/main/THIRD_PARTY_LICENSES.md)。
