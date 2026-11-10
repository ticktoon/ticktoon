# examples

Ticktoon 的在线演示：一个页面，两件事——用 `tick(t)` 播片子，用 `exportComposition` 导出 MP4。

它在引擎仓里，但仍是独立的包：自己的 `package.json`、自己的依赖、自己的开发服务器。引擎的构建、类型检查、`npm pack` 都不碰它（根 `files` 只白名单 `dist/spec/preview/vendor`）。

## 跑起来

```bash
# 1. 仓根出 dist（演示消费的是编译产物，不是源码）
npm install && npm run build

# 2. 回到这里起服务
cd examples && npm install && npm run dev
# http://localhost:5180
```

部署：`npm run build`，产物 `dist/` 是纯静态目录，丢给任意静态托管即可。导出按钮依赖 WebCodecs（Chrome / Edge 可用）。

## 里面有什么

- `src/scenes.ts` — 一条 6 秒、1280×720、30fps 的 composition，三个 `code` clip 首尾相接：深色片头（logo）、柱状图、收尾。换内容只改这里。
- `src/main.ts` — 播放、逐帧、拖时间轴；导出按钮把同一条 composition 交给 `exportComposition`，在浏览器里编码出 MP4 并给下载链接。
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

文件放在仓根 `assets/`，不放 `examples/` 里——README 的 logo、以后的演示片也用这个目录，只存一份。`src/scenes.ts` 用 `import` 引入，Vite 负责哈希并拷进构建产物。

## 依赖怎么写

现在是 `"ticktoon": "file:.."`——链到本仓根，改引擎源码、重新 `npm run build` 就能看到效果。

引擎发到 npm 之后换成版本号即可，演示会变成「一个真正装了 `ticktoon` 的第三方项目」，能顺带验证发布产物是否完整：

```json
{ "dependencies": { "ticktoon": "^0.1.0-alpha.1" } }
```

## 为什么预览和导出不会不一致

播放时每帧调一次 `tick(t)`，导出时逐帧调同一个 `tick(t)` 再编码。只有一条渲染路径，所以没有“预览能看、导出不一样”这回事。
