<div align="center">
  <picture>
    <source media="(prefers-color-scheme: dark)" srcset="https://raw.githubusercontent.com/ticktoon/ticktoon/main/assets/ticktoon_logo.png">
    <img src="https://raw.githubusercontent.com/ticktoon/ticktoon/main/assets/ticktoon_logo_dark_text.png" alt="Ticktoon" width="640">
  </picture>

<p><strong>Canvas 原生视频，浏览器内直接编码。</strong></p>

<p>
    <a href="https://www.typescriptlang.org/"><img alt="TypeScript" src="https://img.shields.io/badge/TypeScript-5.9-3178C6?style=flat-square&logo=typescript&logoColor=white"></a>
    <a href="https://developer.mozilla.org/en-US/docs/Web/API/WebCodecs_API"><img alt="Canvas 和 WebCodecs" src="https://img.shields.io/badge/Canvas%20%2B%20WebCodecs-browser-08A9E6?style=flat-square"></a>
    <a href="https://www.google.com/chrome/"><img alt="适用平台：Chrome" src="https://img.shields.io/badge/Platform-Chrome-263238?style=flat-square&logo=googlechrome&logoColor=white"></a>
    <a href="https://github.com/ticktoon/ticktoon/stargazers"><img alt="GitHub Stars" src="https://img.shields.io/github/stars/ticktoon/ticktoon?style=flat-square&logo=github&label=Stars"></a>
    <a href="https://github.com/ticktoon/ticktoon/blob/main/LICENSE"><img alt="许可证：Apache-2.0" src="https://img.shields.io/badge/License-Apache--2.0-27C9A5?style=flat-square"></a>
  </p>

<p><a href="https://github.com/ticktoon/ticktoon/blob/main/README.md">English</a> · <strong>简体中文</strong></p>
</div>

**Ticktoon 是面向 AI 创作的 Canvas 原生视频渲染引擎。**

`tick(t)` 直接渲染 Canvas 帧并送入编码器，最终在浏览器中导出 MP4。

适合代码视频，也适合需要逐帧控制画面、预览与导出共用同一渲染路径的浏览器应用。

<p align="center">
  <a href="https://ticktoon.github.io/ticktoon/examples/"><img alt="打开在线体验" src="https://img.shields.io/badge/%E5%9C%A8%E7%BA%BF%E4%BD%93%E9%AA%8C-%E7%AB%8B%E5%8D%B3%E6%89%93%E5%BC%80-27C9A5?style=for-the-badge&amp;logo=googlechrome&amp;logoColor=white" height="32"></a>
</p>

**示例** —— 播放、逐帧检查、导出 MP4，并直接查看完整场景代码（[examples 源码](https://github.com/ticktoon/ticktoon/tree/main/examples)）：

![Ticktoon 示例：视频预览、播放控制与场景源码](https://raw.githubusercontent.com/ticktoon/ticktoon/main/assets/example_snapshot.jpg)

## 核心优势

- **轻量** —— 不依赖外部 FFmpeg 或平台专属 compositor 二进制；具备 Canvas 与 WebCodecs 的浏览器环境即可。
- **纯粹** —— 引擎只负责「输入时间，输出帧」；风格包、配音、成片工作流都在上层，预览 Studio 只是这套协议之上的查看器。
- **高效** —— 每帧一次调用，渲染结果直接进编码器：没有 DOM / 页面截图、进程跳转、中间转码，导出耗时主要就是编码耗时。

## 与其他工具的区别

| | 场景模型 | 进入编码器前的路径 |
|---|---|---|
| **Remotion** | React / DOM | 页面截图，或将 DOM 重绘到 Canvas 后编码 |
| **HyperFrames** | HTML / CSS | 逐帧截图后编码 |
| **Ticktoon** | Canvas 场景代码 | `tick(t)` 直接产生 Canvas 帧并进入编码 |

## 文档

- **引擎使用与安装：** [中文](https://github.com/ticktoon/ticktoon/blob/main/docs/engine.zh-CN.md) · [English](https://github.com/ticktoon/ticktoon/blob/main/docs/engine.md)
- **场景编写：** [中文](https://github.com/ticktoon/ticktoon/blob/main/docs/scene.zh-CN.md) · [English](https://github.com/ticktoon/ticktoon/blob/main/docs/scene.md)

**Ticktoon 是稳定的 Canvas 渲染内核。** 内容协议 **v1.0** 及公共 API 兼容契约已冻结，详见[协议与预览接入](https://github.com/ticktoon/ticktoon/blob/main/docs/spec/v1.0.zh-CN.md)（[English](https://github.com/ticktoon/ticktoon/blob/main/docs/spec/v1.0.md)）。

风格包、配音、字幕和完整的 AI 创作工作流位于姊妹仓 [ticktoon-skill](https://github.com/ticktoon/ticktoon-skill)。

## 许可证

Ticktoon 源码采用 Apache-2.0，见 [`LICENSE`](https://github.com/ticktoon/ticktoon/blob/main/LICENSE) 和 [`NOTICE`](https://github.com/ticktoon/ticktoon/blob/main/NOTICE)。商用、闭源衍生、打包进自己的产品都可以，不用另外申请软件许可。第三方组件许可证记录在 [`THIRD_PARTY_LICENSES.md`](https://github.com/ticktoon/ticktoon/blob/main/THIRD_PARTY_LICENSES.md)。
