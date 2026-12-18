# ticktoon 项目

一部影片的完整源码：`film.ts` + `scenes/` 下的普通绘制函数，编译成一个 `tick(frame)`。

这个文件夹由引擎生成。`README.md` 和 `ticktoon.resources.d.ts` 由引擎维护，手改会被覆盖；创作只发生在 `film.ts`、`scenes/`、`timeline.json`、`ticktoon.json` 和 `assets/`。

## 开工前先读契约

**`node_modules/ticktoon/docs/AGENTS.md`** —— 完整契约：命令表、视觉自检流程、工作台边界、常见错法。

契约随引擎版本走，项目里不存副本：`npm i -D ticktoon@latest` 之后，下一轮读到的就是新契约。没装依赖时先 `npm install`。

## 三条硬规则

1. 入口只有 `export function tick(frame: number): void`，时间只能由 `frame / fps` 推导。
2. 禁止 `Date.now()`、`Math.random()`、模块级可变状态。随机用 `api.random()`：零参数，每帧游标归零，结果只由调用顺序决定。
3. `ctx` / `api` / `audio` 是注入的全局自由变量，类型来自 `ticktoon/film`。不要 import，不要自建 canvas。

## 常用命令

| 目的 | 命令 |
| --- | --- |
| 类型与合成检查 | `npm run check` |
| 看整片 | `npx ticktoon sheet --evenly 5 --columns 3` → `.ticktoon/shots/sheet-*.jpg` |
| 交给用户看 | `npx ticktoon reload` |
| 出片 | `npx ticktoon render` |

片长、分辨率、帧率、背景色在 `ticktoon.json`；音频与字幕 cues 在 `timeline.json`。
