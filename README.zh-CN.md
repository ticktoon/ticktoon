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

> **Ticktoon 3.0 是一次破坏性重写。** 2.x 的 scene API 和项目结构与 3.0 不兼容。本 README 介绍 TypeScript 影片项目与 CLI 工作流；详见 [3.0 更新说明](https://github.com/ticktoon/ticktoon/blob/main/docs/release-3.0.zh-CN.md)。

**Ticktoon 是面向 AI 创作的 Canvas 原生视频渲染引擎。**

一条绝对时间线，一个 `tick(frame)`。Ticktoon 将 Canvas 帧直接送入编码器，并在浏览器内导出 MP4 视频。

Ticktoon 适合用代码创作视频，也适合需要逐帧控制画面、让预览与导出共用同一渲染路径的浏览器应用。

<p align="center">
  <a href="https://ticktoon.github.io/ticktoon/#demo"><img alt="观看演示" src="https://img.shields.io/badge/%E6%BC%94%E7%A4%BA-%E8%A7%82%E7%9C%8B%E5%BD%B1%E7%89%87-27C9A5?style=for-the-badge&amp;logo=youtube&amp;logoColor=white" height="32"></a>
</p>

**Showcase** —— 这支电影感示例结合了 Canvas、Three.js、GLB、中文排版和代码合成音频（[影片源码](https://github.com/ticktoon/ticktoon/tree/main/showcases/cinematic-demo)）：

[![Ticktoon 电影感示例](https://raw.githubusercontent.com/ticktoon/ticktoon/main/homepage/assets/poster.jpg)](https://ticktoon.github.io/ticktoon/#demo)

## 快速开始

```bash
npx ticktoon@next init my-film --open        # 创建项目并打开编辑器
npx ticktoon@next shot 1.2 4.6 --project ./my-film
npx ticktoon@next render --project ./my-film # 导出 MP4
```

`init [dir]` 默认初始化当前目录并使用小型 `starter` 模板；加 `--template intro` 可使用更完整的项目宣传片骨架。`workbench [dir]` 接受项目路径，`shot` / `sheet` / `render` /
`feedback` 接受 `--project <dir>`。上面的命令停留在父目录，因此保留 `@next`，避免 npx 解析到
2.x 的 `latest`；执行 `cd my-film` 后，项目本地安装的 3.x 会让 `npx ticktoon` 使用正确版本，
路径参数也可以省略。

需要 Node 22+ 和 Chrome。一部影片就是一个函数 —— `export function tick(frame)`；CLI 自带渲染页面和本地回环服务，无需配置 bundler、开发服务器或页面入口约定。`AGENTS.md` 是 agent 在编写影片前阅读的创作契约。

`workbench` 提供播放、时间轴、圈注、截帧和导出。第一次执行 `shot` / `sheet` 时，如果 workbench 没运行，Ticktoon 会自动后台启动并保留它，让后续截图和 `render` 复用热页面、本地服务与编译结果；通常不需要手动启动。`render` 只复用已有 workbench，不会主动创建常驻进程；`feedback` 只读写圈注文件，不需要浏览器。人要审片时也可以显式运行 `npx ticktoon workbench` 或加 `--detach`。`npx ticktoon close` 会停止当前 active workbench 并关闭浏览器。

### 用于 Agent 平台

如果 Agent 能读写文件并执行 Node 22+ 命令，就不需要单独安装 skill 或 MCP server。初始化后让它阅读 `AGENTS.md`，先用项目的 `check` 脚本做类型与多文件合成编译检查，再用 `shot`、`render` 自查和出片。第一次截图会自动启动并保留 workbench，Agent 不需要自己运行前台常驻命令或管理后台进程。如果平台不会自动加载 `AGENTS.md`，把该文件加入项目指令即可。如果平台不能执行本地 shell 和 Chrome，则需要用一层很薄的工具/MCP 包装调用 CLI，或放到具备这些条件的机器上渲染。

脚手架里的 `film.ts`、配色和旁白都是可运行的 demo。若目标视频不应沿用 Ticktoon 官方示例的外观，要明确给出风格要求，并要求 Agent 替换 demo，而不是只改几句文案。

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

协议版本为 `3.0`，加载时校验。引擎仍专注于 Canvas 渲染内核；风格包、配音、字幕和成片工作流属于更上层的职责。

本包提供用于预览、截帧和导出的项目工作台。风格包、配音、字幕和成片工作流不包含在本包中；未来若增加创作层，也应保持轻量，并基于 `ticktoon` API 及其工作台构建。

## 许可证

Ticktoon 源码采用 Apache-2.0，见 [`LICENSE`](https://github.com/ticktoon/ticktoon/blob/main/LICENSE) 和 [`NOTICE`](https://github.com/ticktoon/ticktoon/blob/main/NOTICE)。商用、闭源衍生和打包进自己的产品均可，无需另行申请软件许可。第三方组件保留各自许可证，记录在 [`THIRD_PARTY_LICENSES.md`](https://github.com/ticktoon/ticktoon/blob/main/THIRD_PARTY_LICENSES.md)。
