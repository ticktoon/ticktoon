<div align="center">
  <picture>
    <source media="(prefers-color-scheme: dark)" srcset="https://raw.githubusercontent.com/shidongdi/ticktoon/main/assets/ticktoon_logo.png">
    <img src="https://raw.githubusercontent.com/shidongdi/ticktoon/main/assets/ticktoon_logo_dark_text.png" alt="Ticktoon" width="640">
  </picture>

<p><strong>可编程视频，浏览器出片。</strong></p>

<p>
    <a href="https://www.typescriptlang.org/"><img alt="TypeScript" src="https://img.shields.io/badge/TypeScript-5.9-3178C6?style=flat-square&logo=typescript&logoColor=white"></a>
    <a href="https://developer.mozilla.org/en-US/docs/Web/API/WebCodecs_API"><img alt="Canvas 和 WebCodecs" src="https://img.shields.io/badge/Canvas%20%2B%20WebCodecs-browser-08A9E6?style=flat-square"></a>
    <a href="https://github.com/shidongdi/ticktoon/tree/main/examples"><img alt="适用平台：Chrome" src="https://img.shields.io/badge/Platform-Chrome-263238?style=flat-square&logo=googlechrome&logoColor=white"></a>
    <a href="https://github.com/shidongdi/ticktoon/stargazers"><img alt="GitHub Stars" src="https://img.shields.io/github/stars/shidongdi/ticktoon?style=flat-square&logo=github&label=Stars"></a>
    <a href="https://github.com/shidongdi/ticktoon/blob/main/LICENSE"><img alt="许可证：Apache-2.0" src="https://img.shields.io/badge/License-Apache--2.0-27C9A5?style=flat-square"></a>
  </p>

<p><a href="https://github.com/shidongdi/ticktoon/blob/main/README.md">English</a> · <strong>简体中文</strong></p>
</div>

**Ticktoon 是面向 AI 视频创作的渲染引擎。**

**Ticktoon 是稳定的 Canvas 渲染内核。** 协议与公共 API 已在 v1.0 冻结；功能演进与 AI 工作流工具在 [`ticktoon-skill`](https://github.com/shidongdi/ticktoon-skill)。

创作层可以用 Claude Opus 5.5 等 AI 模型生成的 Canvas 代码；Ticktoon 通过 canvas video rendering 和 WebCodecs，预览与导出视频。引擎核心的：

- 一个函数 `tick(t)`——给时间，同步返回那一帧，导出和预览调的是同一个。
- 全部画在 canvas 上——没有 Playwright 逐帧截图，不依赖外部 FFmpeg 可执行文件，一个浏览器就够了。

片子出来以后，审片（播放、逐帧、画笔批注）、风格包、配音都在姊妹仓 [`ticktoon-skill`](https://github.com/shidongdi/ticktoon-skill)。

**演示** —— 播放、逐帧、浏览器内导出，录自 [`examples`](https://github.com/shidongdi/ticktoon/tree/main/examples) 页面：

![Ticktoon 演示：examples 页面的播放与导出操作录屏](https://raw.githubusercontent.com/shidongdi/ticktoon/main/assets/ticktoon-demo.gif)

预览画面、导出视频示例： [`examples`](https://github.com/shidongdi/ticktoon/tree/main/examples)。

## 安装

```bash
npm install ticktoon
```

```ts
import { exportComposition } from 'ticktoon/io';

const composition = {
  width: 640, height: 360, duration: 2,
  scenes: [{
    id: 'hello', duration: 2, background: '#ffffff',
    code: `
      ctx.fillStyle = '#263238';
      ctx.font = '48px sans-serif';
      ctx.fillText('Hello Ticktoon', 80 + api.t * 40, 180);
    `,
  }],
};

const mp4 = await exportComposition(composition);
// 消费 ReadableStream<Uint8Array>：await mp4.pipeTo(destination);
```

## 从源码运行

```bash
# 目前只验过 Chrome 120+
git clone https://github.com/shidongdi/ticktoon
cd ticktoon && npm install && npm run build
```

## 说明

* 引擎说明：[English](https://github.com/shidongdi/ticktoon/blob/main/docs/engine.md) · [中文](https://github.com/shidongdi/ticktoon/blob/main/docs/engine.zh-CN.md)。
* 内容协议与预览接入：英文规范源 [`spec/v1.0.md`](https://github.com/shidongdi/ticktoon/blob/main/docs/spec/v1.0.md) · [中文译本](https://github.com/shidongdi/ticktoon/blob/main/docs/spec/v1.0.zh-CN.md)。
* 场景编写：[English](https://github.com/shidongdi/ticktoon/blob/main/docs/scene.md) · [中文](https://github.com/shidongdi/ticktoon/blob/main/docs/scene.zh-CN.md)。

## 许可证

Ticktoon 源码采用 Apache-2.0，见 [`LICENSE`](https://github.com/shidongdi/ticktoon/blob/main/LICENSE) 和 [`NOTICE`](https://github.com/shidongdi/ticktoon/blob/main/NOTICE)。商用、闭源衍生、打包进自己的产品都可以，不用另外申请软件许可。第三方许可证记录在 [`THIRD_PARTY_LICENSES.md`](https://github.com/shidongdi/ticktoon/blob/main/THIRD_PARTY_LICENSES.md) 。
