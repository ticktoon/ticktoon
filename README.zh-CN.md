<div align="right">
  <a href="https://github.com/ticktoon/ticktoon/blob/main/README.md">English</a>
</div>

<div align="center">
  <picture>
    <source media="(prefers-color-scheme: dark)" srcset="https://raw.githubusercontent.com/ticktoon/ticktoon/main/assets/ticktoon_logo.png">
    <img src="https://raw.githubusercontent.com/ticktoon/ticktoon/main/assets/ticktoon_logo_dark_text.png" alt="Ticktoon" width="380">
  </picture>

  <h1>用代码，写视频。</h1>

  <p>
    Ticktoon 3.0 是基于Canvas的确定性视频引擎。
    从 <code>tick(frame)</code> 到 MP4，预览、审片与导出共享同一条绝对时间线。
  </p>

  <p>
    <a href="https://www.typescriptlang.org/"><img alt="TypeScript" src="https://img.shields.io/badge/TypeScript-5.9-3178C6?style=flat-square&amp;logo=typescript&amp;logoColor=white"></a>
    <a href="https://developer.mozilla.org/en-US/docs/Web/API/WebCodecs_API"><img alt="Canvas 和 WebCodecs" src="https://img.shields.io/badge/Canvas%20%2B%20WebCodecs-browser-08A9E6?style=flat-square"></a>
    <a href="https://www.google.com/chrome/"><img alt="适用平台：Chrome" src="https://img.shields.io/badge/Platform-Chrome-263238?style=flat-square&amp;logo=googlechrome&amp;logoColor=white"></a>
    <a href="https://github.com/ticktoon/ticktoon/stargazers"><img alt="GitHub Stars" src="https://img.shields.io/github/stars/ticktoon/ticktoon?style=flat-square&amp;logo=github&amp;label=Stars"></a>
    <a href="https://github.com/ticktoon/ticktoon/blob/main/LICENSE"><img alt="许可证：Apache-2.0" src="https://img.shields.io/badge/License-Apache--2.0-27C9A5?style=flat-square"></a>
  </p>

</div>

<br>

<p align="center">
  <a href="https://ticktoon.github.io/ticktoon/homepage/">
    <img src="https://raw.githubusercontent.com/ticktoon/ticktoon/main/assets/ticktoon_studio.jpg" alt="Ticktoon 工作台截图" width="100%">
  </a>
</p>

<p align="center"><sub>Ticktoon 工作台</sub></p>

## 快速开始

需要 **Node 22+** 和 **Chrome**。无需外部 FFmpeg、bundler 或开发服务器。

```bash
npx ticktoon init my-film --open
```

一条命令完成项目创建、依赖安装并打开工作台。把 `my-film` 换成 `.`，可在当前空目录初始化。

## 为什么是 Ticktoon

| | |
|---|---|
| **01 / 绝对时间，逐帧确定**<br>所有画面由 `frame / fps` 推导。Seek、截帧和导出求值同一帧。 | **02 / Canvas + Three.js**<br>自由组合 2D 绘制、WebGL 图层、GLB 模型、字体、图片、视频和数据素材。 |
| **03 / 直接编码为 MP4**<br>Canvas 帧直接进入 WebCodecs 与 MP4 muxer，不做 DOM 截图，也不需要逐帧图片序列。 | **04 / 为创作与 Agent 设计**<br>工作台提供播放、时间轴、圈注和导出；`AGENTS.md`、资源类型与编译诊断让 Agent 能自查和修复。 |

## 一个文件夹，就是一部影片

```text
my-film/
├─ film.ts              # 唯一影片入口
├─ scenes/              # 普通绘制函数，按时间组织画面
├─ assets/              # 图片、字体、音频、视频、GLB、数据
├─ ticktoon.json        # 尺寸、fps、时长、资源声明
├─ timeline.json        # 文件音频与字幕 cues
└─ AGENTS.md            # Agent 创作契约
```

没有 scene 生命周期、页面入口约定或独立前端工程。文件组织、import 和转场由普通 TypeScript 代码负责，运行时始终是一条绝对时间线。

## 如何使用

* **手动创作：** 编辑 `film.ts` 和 `scenes/`，运行 `npx ticktoon reload`，即可在工作台预览、圈注并导出 MP4。
* **Agent 平台：** 先对 Agent 说“帮我执行 `npx ticktoon init my-film --open`”，然后直接提需求：“用 Ticktoon 制作 xxx”。

## 与其他工具的区别

| | 创作模型 | 进入编码器前的路径 |
|---|---|---|
| **Remotion** | React / DOM | 页面截图，或将 DOM 重绘到 Canvas 后编码 |
| **HyperFrames** | HTML / CSS | 逐帧截图后编码 |
| **Ticktoon** | 一个 TypeScript 影片项目，一条绝对时间线 | `tick(frame)` 直接产生 Canvas 帧并送入编码 |

## 文档

- **3.0 更新说明：** [English](https://github.com/ticktoon/ticktoon/blob/main/docs/release-3.0.md) · [简体中文](https://github.com/ticktoon/ticktoon/blob/main/docs/release-3.0.zh-CN.md)
- **引擎使用与安装：** [English](https://github.com/ticktoon/ticktoon/blob/main/docs/engine.md) · [简体中文](https://github.com/ticktoon/ticktoon/blob/main/docs/engine.zh-CN.md)
- **内部实现与资源模型：** [English](https://github.com/ticktoon/ticktoon/blob/main/docs/internals.md) · [简体中文](https://github.com/ticktoon/ticktoon/blob/main/docs/internals.zh-CN.md)
- **Agent 创作契约：** [`templates/shared/AGENTS.md`](templates/shared/AGENTS.md)
- **本地开发：** [CONTRIBUTING.md](CONTRIBUTING.md)
- **协议类型：** [`src/protocol.ts`](src/protocol.ts)（仓库源码；npm 包内为 `dist/protocol.d.ts`）
- **多文件编译器与 source map 诊断：** `ticktoon/compiler`

## 命令速查

| 命令 | 用途 |
| --- | --- |
| `npx ticktoon init [dir]` | 创建或刷新项目；省略 `dir` 时使用当前目录。`--open` 打开工作台，`--template intro` 使用更完整的宣传片骨架。 |
| `npx ticktoon <项目名>` | `init <项目名>` 的简写。 |
| `npx ticktoon workbench [dir]` | 打开项目工作台；`--detach` 在后台启动并返回 URL。 |
| `npx ticktoon reload` | 重新编译并刷新当前工作台；修改代码后使用。 |
| `npx ticktoon shot <时间...>` | 截取指定时间的 PNG，写入 `.ticktoon/shots/`。 |
| `npx ticktoon sheet [时间...]` | 生成联系表；常用参数为 `--evenly 5` 和 `--columns 3`。 |
| `npx ticktoon render` | 渲染整片并导出 MP4；用 `--out out/film.mp4` 指定输出路径。 |
| `npx ticktoon compile [dir]` | 执行多文件合成编译与资源检查，不启动浏览器；`--out film.js` 可输出合成结果。 |
| `npx ticktoon feedback` | 列出未处理圈注；`--json` 输出 JSON。`resolve` / `dismiss` / `delete <id>` 处理指定圈注。 |
| `npx ticktoon close` | 停止当前工作台并关闭宿主浏览器。 |
| `npm run check` | 在项目内执行 TypeScript 类型检查和多文件编译。 |

`shot`、`sheet`、`render`、`compile` 和 `feedback` 可用 `--project <dir>` 指定项目；在项目目录内运行时可以省略。`shot` / `sheet` / `render` 使用独立临时会话，不依赖也不会关闭正在运行的 Studio；需要交互审片和圈注时显式启动 `workbench`。完整参数可运行 `npx ticktoon --help` 查看。

## 许可证

Ticktoon 源码采用 Apache-2.0，见 [`LICENSE`](https://github.com/ticktoon/ticktoon/blob/main/LICENSE) 和 [`NOTICE`](https://github.com/ticktoon/ticktoon/blob/main/NOTICE)。商用、闭源衍生和打包进自己的产品均可，无需另行申请软件许可。第三方组件保留各自许可证，记录在 [`THIRD_PARTY_LICENSES.md`](https://github.com/ticktoon/ticktoon/blob/main/THIRD_PARTY_LICENSES.md)。
