# 宿主浏览器：一个实例，所有截图

`ticktoon/host` 把 Chrome 的生命周期收进引擎。agent 不再拼 `chrome.exe --headless=new ...`，
也不再为每张图付一次冷启动。

```
npx ticktoon open          # 打开 / 复用宿主浏览器（--app 窗口，无地址栏）
npx ticktoon shot 1.2 4.6  # 在同一实例里截帧
npx ticktoon sheet 0 3 6 9 # 截 9 帧并拼一张联系表
```

## 为什么必须有宿主层

引擎是浏览器运行时：`tick(frame)` 画的是 Canvas，导出走 WebCodecs，3D 走 WebGL。
`ticktoon/io` 的 `FrameCaptureSession` 是**页面内** API，Node 里 `new` 不出来。
所以"截一张图"必然要一个浏览器上下文——问题只在于**开几次**。

宿主层回答的就是这个问题：一个 profile、一个端口、一个窗口，全部命令共用。

## 单例是怎么做到的

agent 每次调用都是一个独立的 Node 进程，所以单例不能放在模块内存里。它放在：

- `~/.ticktoon/browser.json` —— 记录端口、profile 目录、启动时间
- `~/.ticktoon/chrome-profile` —— 固定 `--user-data-dir`

每次命令的顺序是 **先探测、再启动**：

1. 读 `browser.json`，`GET /json/version` 探活
2. 活着 → 直接连 CDP，不碰进程
3. 死了 → 清掉失效记录，`--remote-debugging-port=0` 启动，读 `DevToolsActivePort` 拿端口，写回 `browser.json`

顺序不能反。Chrome 对同一个 `--user-data-dir` 有单实例锁：第二次启动会把命令行 URL
转发给已有实例然后自己退出，**并忽略你请求的调试端口**。先启动再探测只会得到"看起来起来了但连不上"。

## 有头还是无头

默认有头。这不只是"人能看到"，而是渲染速度问题。同一个 9 帧联系表，本机实测：

| 模式 | 渲染后端 | 4 帧耗时 | 每帧 |
| --- | --- | --- | --- |
| 有头 `--app` | 真实 GPU | ~1.5 s | 220–380 ms |
| `--headless=new` | SwiftShader 软件光栅 | 18–20 s | ~4.7 s |

3D 影片在 headless 下慢一个数量级，因为 WebGL 落到软件渲染。CI 里没有桌面时才用 `--headless`：

```
npx ticktoon shot 1.2 4.6 --headless
```

## 导出

`ticktoon export` 在同一个实例里跑完整片渲染。13 秒 1080p 的 3D 样片（390 帧 + 程序化音频）
本机约 11.5 秒完成，产物 10.74 MB：

- h264 1920×1080 / 30fps / 390 帧 / 6.9 Mbps
- aac 音轨
- 时长精确 13.000 秒

导出调的是页面里的 `exportFilm`，也就是播放用的同一个 `tick(t)`：预览看到什么，导出的就是什么。

## 页面约定

宿主不关心影片怎么写的，只要求页面提供定位和画布。默认约定（examples 就是这样）：

- `#scrub` —— 时间轴 input，设值后派发 `input` 事件即跳转
- `#readout` —— 文本里以目标时间开头就算这一帧画完（例如 `4.60 / 10.80 s`）
- `#mount canvas` —— 播放器画布

其他项目可以整体覆盖，不必改结构：

```js
window.__ticktoonCapture = {
  canvas: player.canvas,
  seek: async (time) => { await player.renderAt(time); },
};
```

导出需要另一个钩子：一个返回 MP4 流的函数。引擎自带的 `preview/export-page.ts` 就是这个形状，
examples 里只有一行：

```js
window.__ticktoonExport = (options) => exportFilm(film, { three, ...options });
```

宿主负责把流收成 Blob、POST 回本地端口、流式写盘——页面不需要知道文件在哪。
大文件不走 CDP：`/file` 端点直接把请求体 pipe 到目标文件，宿主堆里不留整段视频。

## 命令

| 命令 | 作用 |
| --- | --- |
| `open [--url=] [--headless]` | 打开或复用宿主浏览器 |
| `shot <时间...> [--out=]` | 每帧存一张 PNG，输出路径、尺寸、页内耗时 |
| `sheet <时间...> [--columns=] [--cellWidth=]` | 页内拼联系表，回传一张 JPEG |
| `export [--out=file.mp4]` | 整片渲染，边渲染边编码，直接写 MP4 |
| `reload` | 影片代码变了，让页面重载；浏览器不重启 |
| `status` | 端口、版本、profile 路径 |
| `close` | 关浏览器（下一条命令会重新拉起） |
| `reap` | 清掉已失效的状态记录 |

`shot` / `sheet` 结束后只断开 CDP 连接，**不关浏览器**。这是复用成立的前提。

## 环境变量

| 变量 | 作用 |
| --- | --- |
| `TICKTOON_URL` | 默认页面地址，缺省 `http://127.0.0.1:5180/` |
| `TICKTOON_HOME` | 状态与 profile 的根目录，缺省 `~/.ticktoon` |
| `TICKTOON_CHROME_PATH` / `CHROME_PATH` | 指定 Chrome 可执行文件 |

页面服务器（`npm run dev`）需要先起来；宿主只负责浏览器，不托管静态资源。

## 和 skill 的区别

`ticktoon-skill` 的 `stills.mjs` 每次截帧都 `launchChrome()` 起一个 `mktemp` profile，
close 没走到就留下进程和目录。宿主层把这件事反了过来：**常驻一个实例，按需连接**。
清理逻辑归引擎，不再依赖调用方记得 `taskkill`。
