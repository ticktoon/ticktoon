# examples

[English](README.md) · **简体中文**

Ticktoon 的在线演示：一个页面，两个功能——用 `tick(t)` 预览，用 `exportComposition` 导出 MP4。

## 跑起来

```bash
cd examples
npm install
npm run dev
# http://localhost:5180
```

## 里面有什么

- `src/scenes.ts` — 一条 6 秒、1280×720、30fps 的 composition，三个 `code` clip 首尾相接：深色片头（logo）、柱状图、收尾。换内容只改这里。
- `src/main.ts` — 播放、逐帧、拖时间轴；导出按钮把同一条 composition 交给 `exportComposition`，在浏览器里编码出 MP4 并给下载链接。
- `src/assets/` — 示例自己使用的 logo 和字体。
- `index.html` — 页面壳和样式。

## 图片和字体怎么用

两者都走 clip 的 `resources`，不在 ctx 里硬编码路径，也不堆系统字体名。

```ts
resources: [
  { type: 'image', name: 'logo', src: logoUrl },
  { type: 'font',  name: 'Alimama ShuHeiTi', src: displayUrl },
]
```

- 图片：帧代码里 `const logo = api.img('logo')` 拿到 `CanvasImageSource`，直接 `drawImage`。加载在 clip 的 `ready` 里完成，帧函数里只做同步绘制。
- 字体：`name` 就是注册给 `FontFace` 的 family 名，加载完 `ctx.font = '86px "Alimama ShuHeiTi"'` 直接用。**不写 weight**——这两个文件各自只有一种字重，写死 `bold` 会让浏览器二次合成加粗，字形反而变脏。
- 中文缺字会自动落到系统字体；需要固定中文形态就换一个带中文的字体文件。

示例素材放在 `examples/src/assets/`。