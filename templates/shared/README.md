# ticktoon 项目

一部影片的完整源码：`film.ts` + `scenes/` 下的普通绘制函数，编译成一个 `tick(frame)`。

这个文件夹由引擎生成。`README.md` 和 `ticktoon.resources.d.ts` 由引擎维护，手改会被覆盖；创作只发生在 `film.ts`、`scenes/` 及其他本地 `.ts` 模块（如 `shared.ts`）、`timeline.json`、`ticktoon.json` 和 `assets/`。

## 开工前先读

- **引擎参考手册**：`node_modules/ticktoon/docs/AGENTS.md` —— 硬规则、类型与 API、资源声明、编译约束、命令速查、工作台与圈注协议。随引擎版本走，项目里不存副本；没装依赖先 `npm install`。

## 最小创作闭环

1. **写**：在 `film.ts` / `scenes/` 里按帧号绘制；配置写在 `ticktoon.json`，音频与字幕 cues 写在 `timeline.json`。
2. **编译**：`npm run check`（类型 + 合成编译，不启动浏览器；硬规则的错误会在这里报出来）。
3. **看**：用 `npx ticktoon workbench . --no-open` 拿到预览地址，在浏览器里查看、圈注，确认后导出 MP4。
4. **改**：按反馈或工作台圈注修改，重复 2–3。

## 交付与工作台

- 默认交付 Studio 预览，由用户在工作台查看、圈注并自行点击导出按钮导出 MP4。只有用户明确要求导出 MP4 时，才运行 `npx ticktoon render`（默认产物在 `.ticktoon/exports/`，指定文件名加 `--out`）。
- 交付前先运行 `npx ticktoon workbench --status`：`url` 显示的不是当前项目，就用 `npx ticktoon workbench .` 原地切换；`active=false` 时用宿主托管的后台任务运行 `npx ticktoon workbench . --no-open`（固定端口 3473、占用顺延），把打印的 URL 文本交给用户。
- 只把 URL 文本交给用户：不代开宿主预览面板、侧边栏或浏览器窗口；`headless=true` 时旧标签页可能已失效，提醒用户用新地址。
- 导出后不要 `npx ticktoon close`，也不要主动停止后台工作台；只有用户明确要求关闭或排查故障时才关闭。
- 服务停止后页面上的导出、圈注会提示断开，重启工作台并把新地址交给用户。

## 配置在哪

片长、分辨率、帧率、背景色在 `ticktoon.json`；音频与字幕 cues 在 `timeline.json`。
