<div align="right">
  <a href="https://github.com/ticktoon/ticktoon/blob/main/README.md">English</a>
</div>

<div align="center">
  <picture>
    <source media="(prefers-color-scheme: dark)" srcset="https://raw.githubusercontent.com/ticktoon/ticktoon/main/assets/ticktoon_logo.png">
    <img src="https://raw.githubusercontent.com/ticktoon/ticktoon/main/assets/ticktoon_logo_dark_text.png" alt="Ticktoon" width="380">
  </picture>

  <h1>一个文件夹，就是一部影片。</h1>

  <p>
    Ticktoon 是基于 Canvas 的代码视频引擎。
    从 <code>tick(frame)</code> 到 MP4，预览、审片与导出，一个浏览器环境全搞定。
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

## 案例作品

<p align="center">
  <a href="https://ticktoon.github.io/">
    <img src="https://raw.githubusercontent.com/ticktoon/ticktoon/main/assets/gallery-showcase.jpg" alt="Ticktoon 影片作品集" width="100%">
  </a>
</p>

<p align="center"><sub>在 <a href="https://ticktoon.github.io/">Ticktoon 作品集</a> 中观看由 TypeScript 实时渲染的影片，并查看对应源码。</sub></p>

## 快速开始

需要 Node.js 18.18+ 和 Chrome。如果使用 Agent 创作，建议直接从 [Ticktoon Skill](https://github.com/ticktoon/ticktoon-skill) 开始，其中包含固定配方、语音、素材、字幕和审片工作流。

对 Agent 说：

> 执行 `npx ticktoon init my-film`。制作一个关于「主题」的 10 秒竖版视频。

Agent 会自动安装 Ticktoon → 创建 `my-film` 项目 → 编写画面 → 编译与画面自检 → 打开预览工作台，交给你验收和导出。

## 为什么是 Ticktoon

| | |
|---|---|
| **01 / 绝对时间，逐帧确定**<br>所有画面由 `frame / fps` 推导。Seek、截帧和导出求值同一帧。 | **02 / Canvas + Three.js**<br>自由组合 2D 绘制、WebGL 图层、GLB 模型、字体、图片、视频和数据素材。 |
| **03 / 直接编码为 MP4**<br>Canvas 帧直接进入 WebCodecs 与 MP4 muxer，不做 DOM 截图，也不需要逐帧图片序列。 | **04 / 为创作与 Agent 设计**<br>工作台提供播放、时间轴、圈注和导出；创作契约（`AGENTS.md`）随引擎发布，加上资源类型与编译诊断，让 Agent 能自查和修复。 |

## 项目结构

```text
my-film/
├─ film.ts              # 唯一影片入口
├─ scenes/              # 普通绘制函数，按时间组织画面
├─ assets/              # 图片、字体、音频、视频、GLB、数据
├─ ticktoon.json        # 尺寸、fps、时长、资源声明，可选 title/author/description
├─ timeline.json        # 文件音频与字幕 cues
└─ README.md            # 生成物，指向引擎里的创作契约
```

没有 scene 生命周期、页面入口约定或独立前端工程。文件组织、import 和转场由普通 TypeScript 代码负责，运行时始终是一条绝对时间线。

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
- **Agent 创作契约：** [`docs/AGENTS.md`](docs/AGENTS.md)
- **本地开发：** [CONTRIBUTING.md](CONTRIBUTING.md)
- **协议类型：** [`src/protocol.ts`](src/protocol.ts)（仓库源码；npm 包内为 `dist/protocol.d.ts`）
- **多文件编译器与 source map 诊断：** `ticktoon/compiler`

## 命令速查

| 命令 | 用途 |
| --- | --- |
| `npx ticktoon init [dir]` | 创建或刷新项目；省略 `dir` 时使用当前目录。`--open` 打开工作台，`--template intro` 使用更完整的宣传片骨架。 |
| `npx ticktoon <项目名>` | `init <项目名>` 的简写。 |
| `npx ticktoon workbench [dir]` | 打开或复用 Studio 并显示 `dir`；传 `.` 时打开当前项目，若当前目录是项目集合则列出全部子项目；详见[工作台](#工作台)。 |
| `npx ticktoon config [--projects-root=<目录>]` | 查看或设置 Studio 项目下拉框扫描的父目录；详见[工作台](#工作台)。 |
| `npx ticktoon reload` | 重新编译并刷新当前工作台；修改代码后使用。 |
| `npx ticktoon shot <时间...>` | 截取指定时间的 JPEG（q0.92）帧，写入 `.ticktoon/shots/`；加 `--png` 输出无损。 |
| `npx ticktoon sheet [时间...]` | 生成联系表；常用参数为 `--evenly 5` 和 `--columns 3`。 |
| `npx ticktoon render` | 渲染整片并导出 MP4；不带 `--out` 时写入 `.ticktoon/exports/<项目名>-<时间戳>.mp4`，也可用 `--out out/film.mp4` 指定路径。`--quantizer N`（0–51，越小越清晰，默认 20）或 `--bitrate 10M`（目标码率）可覆盖默认编码质量。 |
| `npx ticktoon compile [dir]` | 执行多文件合成编译与资源检查，不启动浏览器；`--out film.js` 可输出合成结果。 |
| `npx ticktoon bundle [dir] --out site` | 将单个项目或项目集合打包为浏览器可分发产物；输出 `projects.json`、各项目的 `film.json`、源码清单和素材，不启动 Chrome。 |
| `npx ticktoon feedback` | 列出未处理圈注；`--json` 输出 JSON。`resolve` / `dismiss` / `delete <id>` 处理指定圈注。 |
| `npx ticktoon close` | 停止当前工作台并关闭宿主浏览器。 |
| `npm run check` | 在项目内执行 TypeScript 类型检查和多文件编译。 |

`shot`、`sheet`、`render`、`compile` 和 `feedback` 可用 `--project <dir>` 指定项目；在项目目录内运行时可以省略。完整参数可运行 `npx ticktoon --help` 查看。

## 浏览器 Bundle

使用 `bundle` 把项目集合转换成浏览器可直接加载的静态产物，无需 Node 或本地服务：

```bash
npx ticktoon bundle . --out site
```

输出包含 `projects.json`、`projects/<name>/film.json`、`projects/<name>/sources.json`、复制后的 `assets/` 和浏览器可直接运行的 `runtime/`。资源 URL 相对于 HTML 文档，因此可直接部署到 GitHub Pages 的项目子路径。在 CI 中构建一次，再把输出目录交给任意静态托管即可。显式项目集合也可用 `npx ticktoon workbench films` 打开。

## 工作台

浏览器里的编辑器：播放、时间轴、圈注、封面、导出 MP4。所有项目共用同一个常驻 Studio，切换项目不会关闭它。概览面板会显示项目目录路径（点击即复制）；「把当前帧设为封面」会把当前画面写成项目根的 `poster.jpg`，`bundle` 打包时直接带到 gallery 里。

<p align="center">
  <a href="https://ticktoon.github.io/">
    <img src="https://raw.githubusercontent.com/ticktoon/ticktoon/main/assets/ticktoon_studio.jpg" alt="Ticktoon 工作台截图" width="100%">
  </a>
</p>

<p align="center"><sub>Ticktoon 工作台</sub></p>

| 命令 | 用途 |
| --- | --- |
| `npx ticktoon workbench [dir]` | 打开 Studio 并显示 `dir`；已有 Studio 则原地切换，不另起、不重启 |
| `npx ticktoon init [dir] --open` | 创建或刷新项目后接入同一个常驻 Studio：已有 Studio 就切过去，没有才启一个 |
| `npx ticktoon workbench` | 没有活跃 Studio 时先开空 Studio，在顶栏下拉框选项目 |
| `npx ticktoon workbench .` | 打开当前项目；在 showcase 目录运行时打开项目选择器并列出全部子项目 |
| `npx ticktoon workbench --no-open` | 不弹窗口，页面放在私有的一次性无头 Chrome，只打印 URL 交给用户自己打开 |
| `npx ticktoon workbench --detach` | 后台启动并返回 URL |
| `npx ticktoon workbench --status` | 只探测、不启动，输出 JSON（字段见下） |
| `npx ticktoon reload` | 重新编译并刷新当前页面 |
| `npx ticktoon close` | 停止工作台并关闭宿主浏览器 |

### 复用与刷新

- 带目录复用时通过 CDP 刷新页面：切项目整页重载，同项目就地重建影片并保留播放位置，不用手动点刷新。
- 自动刷新只对 Ticktoon 受管 Chrome 生效。标签页已关闭、或页面在你自己的浏览器打开时，命令只返回 URL 并提示手动刷新，不会另开 Chrome。
- Agent 只把 URL 文本交给你、由你自己打开：它不替你开宿主预览面板，因为你可能已经有这个地址的标签页，面板只会多出一块重复视图。
- 顶栏下拉框切换项目同样原地重编译，圈注与资源跟随当前显示的项目。

### 项目来源与状态

| 项 | 位置 / 说明 |
| --- | --- |
| 下拉框扫描的父目录 | `npx ticktoon workbench .` 在当前目录包含子项目时使用当前目录；也可用 `npx ticktoon config --projects-root <目录>` 持久化，未设置时取当前项目父目录，空 Studio 无项目时取当前目录 |
| 运行时状态 | `~/.ticktoon/workbench.json`，全局单份，`dir` 记录当前显示的项目 |
| 用户配置 | `~/.ticktoon/config.json` |
| 端口 | 固定 3473，占用则顺延 |
| 命令行显式指定 | `npx ticktoon workbench <目录>` 可以打开父目录之外的任意 ticktoon 项目（例如仓库自带的 playground）；此时下拉框会临时补上当前项目，父目录设置不变 |

`workbench --status` 的 JSON：

| 字段 | 含义 |
| --- | --- |
| `active` | 是否已有活跃 Studio |
| `url` | 页面地址 |
| `dir` | 当前显示的项目；空 Studio 未选项目时为空串 |
| `pid` | Studio 进程号，用于确认是否还活着 |
| `headless` | `false` 是用户手动开的有窗口 Studio；`true` 是 agent 起的无头工作台 |

不用 `workbench` 也能出图：`shot` / `sheet` / `render` 在一次性无头 Chrome（临时 profile，用完即关）中运行，不弹窗口，也不依赖、不会关闭正在运行的 Studio。

## 上层应用接入

把 Ticktoon 当渲染内核。上层应用用自己的 AI 工具生成项目文件，通过 CLI（`compile` / `shot` / `render`）或 `ticktoon/compiler` 驱动，工作台只承担预览和圈注。

## 许可证

Ticktoon 源码采用 Apache-2.0，见 [`LICENSE`](https://github.com/ticktoon/ticktoon/blob/main/LICENSE) 和 [`NOTICE`](https://github.com/ticktoon/ticktoon/blob/main/NOTICE)。商用、闭源衍生和打包进自己的产品均可，无需另行申请软件许可。第三方组件保留各自许可证，记录在 [`THIRD_PARTY_LICENSES.md`](https://github.com/ticktoon/ticktoon/blob/main/THIRD_PARTY_LICENSES.md)。
