# examples

[English](README.md) · **简体中文**

Ticktoon 在线示例：一条 12 秒、1280×720、30 fps 的影片，包含两个 Three.js 视图，以及播放、逐帧、拖动时间轴和浏览器内 MP4 导出。

## 跑起来

`ticktoon` 通过 `file:..` 链接到引擎仓，因此需要先构建引擎，生成 `dist`：

```bash
# 仓库根目录
npm install
npm run build

cd examples
npm install
npm run dev
# http://localhost:5180
```

修改引擎源码后，在仓库根目录重新执行 `npm run build`。Vite 会通过链接读取 `ticktoon` 的 `dist` 入口。

### 切换本地 / npm 引擎

手动修改时可以参考下面的 JSONC 注释形式（仅用于说明；真正的 `package.json` 不允许注释）：

```jsonc
"dependencies": {
  "ticktoon": "file:..",          // 本地引擎
  // "ticktoon": "3.0.0-beta.1"  // npm 发布的预发布版本
}
```

也可以用命令自动切换并重新安装：

```bash
npm run engine:local
npm run engine:npm
```

## 里面有什么

- `src/film.ts` — 完整影片工厂和 `tick(frame)`。Three 资产在顶层初始化一次，每帧都由绝对 `api.t` 计算。
- `src/main.ts` — 播放、逐帧、通过 `player.renderAt()` 拖动时间轴，以及通过 `exportFilm()` 导出 MP4。
- `index.html` — 页面壳和样式。

示例使用当前 3.0 工厂协议：Three 资产在顶层初始化一次，`tick(frame)` 根据绝对 `api.t` 计算每一帧，播放走资源感知的 `Player.render()`，导出走 `exportFilm()`。
