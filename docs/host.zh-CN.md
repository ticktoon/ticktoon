# 宿主：一个浏览器，从 `film.ts` 到 MP4

`ticktoon/host` 把浏览器生命周期和静态服务一起收进引擎。接入方只需要一个 `film.ts`：

```
npx ticktoon              # 初始化项目：film.ts / ticktoon.json / AGENTS.md
npx ticktoon shot 1.2 4.6 # 截帧，不需要 dev server
npx ticktoon render       # 整片导出 MP4
```

## 项目模式：没有 dev server，也没有页面

引擎是浏览器运行时：`tick(frame)` 画的是 Canvas，导出走 WebCodecs，3D 走 WebGL。
`ticktoon/io` 的 `FrameCaptureSession` 是**页面内** API，Node 里 `new` 不出来。
所以"截一张图"必然要一个浏览器上下文——问题只在于**开几次**，以及**页面从哪来**。

3.0 的编译在 Node 侧完成（`ticktoon/compiler`），运行时只接收一个 `code` 字符串。
于是页面可以是引擎自带的：`dist/code-page.html` 向宿主要编译结果，建 `Player`，暴露截帧和导出钩子。
宿主在同一次会话里用**一个 loopback 端口**提供三样东西：

| 路径 | 内容 |
| --- | --- |
| `/code-page.html`、`/code-page.js` | 引擎自带的渲染页与打包产物 |
| `/film` | 现场编译 `film.ts` 得到的 `{ width, height, fps, duration, code, resources }` |
| `/asset/*` | 项目里的 `assets/`，资源 `src` 在 `/film` 里被改写成同源 URL |

因此接入方不需要 vite、不需要自己写页面、不需要满足任何 DOM 约定。
`ticktoon.json` 里的资源声明也在这里生效：`api.img('logo')` 拿到的就是 `/asset/assets/logo.svg`。

## 为什么默认是 TypeScript

`film.ts` 里的类型**不上屏**：esbuild 在打包前把标注擦掉，运行时拿到的仍是普通 JS，
所以类型零运行时成本。收益全在编写期——一个拼错的 API 名或资源名，`npx tsc --noEmit`
当场报出来，而不用起一次会话、渲染一遍才发现。

`init` 因此生成三个与类型有关的文件：

| 文件 | 作用 | 是否会被覆盖 |
| --- | --- | --- |
| `tsconfig.json` | `lib: DOM`、`strict`、`allowImportingTsExtensions` | 否（已存在则保留） |
| `ticktoon.env.d.ts` | 把 `ctx` / `api` / `audio` 声明为全局（运行时直接调 `tick`，没有 import 可接） | 否 |
| `ticktoon.resources.d.ts` | 按 `ticktoon.json` 生成 `ResourceMap`，让 `api.img('logo')` 拒绝未声明的名字 | **是，每次 `npx ticktoon` 重写** |

最后一个是派生文件：它必须跟着配置走，否则会出现"配置里有、类型里没有"的漂移。
所以它每次都被重写，而 `film.ts` 永远不会被动。

类型入口只有一个：

```ts
import type { FilmApi, FilmAudio, FilmContext, PcmSound } from 'ticktoon/film';
```

`ticktoon` 主入口也导出同一组类型（来自同一份声明），两者不会描述出不同的 API。

编译期诊断同样带修复建议。每一条 error 下面都有 `fix:`，写的是可以直接粘的代码：

```
film.ts:42:16 FILM_RESOURCE_MISSING api.img("hero") has no matching declared image resource
  fix: Add it to ticktoon.json:
         "resources": [{ "type": "image", "name": "hero", "src": "assets/hero" }]
```

这比文档更省：它不占每次会话的上下文，只在真出错的那一刻出现，而且给的是这个项目里的具体名字。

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

`preview` 运行时会把页面 URL 写进项目的 `.ticktoon/preview.json`。其他命令读到这条记录就**复用它**，
不再起第二个服务、也不导航窗口——否则预览的自动重载会指向一个已经退出的端口。
复用前会强制重载一次页面，保证抓到的是磁盘上当前的 `film.ts`，而不是预览启动时的版本。

## 有头还是无头

默认有头。这不只是"人能看到"，而是渲染速度问题。本机实测：

| 模式 | 渲染后端 | 4 帧耗时 | 每帧 |
| --- | --- | --- | --- |
| 有头 `--app` | 真实 GPU | ~1.5 s | 220–380 ms |
| `--headless=new` | SwiftShader 软件光栅 | 18–20 s | ~4.7 s |

3D 影片在 headless 下慢一个数量级，因为 WebGL 落到软件渲染。CI 里没有桌面时才用 `--headless`：

```
npx ticktoon shot 1.2 4.6 --headless
```

## 导出

`ticktoon render` 在同一个实例里跑完整片渲染。实测（1920×1080 / 30fps）：

| 场景 | 耗时 |
| --- | --- |
| 10 秒示例片（300 帧），冷态 | 4.5 s |
| 13 秒 3D 样片（390 帧 + 程序化音频），冷态 | 11.5 s |

导出调的是页面里的 `exportFilm`，也就是播放用的同一个 `tick(t)`：预览看到什么，导出的就是什么。
产物经过 ffprobe 校验为 h264 + aac、帧数与时长精确匹配。

## 页面约定（仅限手写页面）

项目模式不需要任何页面约定。只有当你用 `--url=` 指向自己的页面时才需要提供定位和画布：

- `#scrub` —— 时间轴 input，设值后派发 `input` 事件即跳转
- `#readout` —— 文本里以目标时间开头就算这一帧画完（例如 `4.60 / 10.80 s`）
- `#mount canvas` —— 播放器画布

或者整体覆盖：

```js
window.__ticktoonCapture = {
  canvas: player.canvas,
  seek: async (time) => { await player.renderAt(time); },
};
```

导出需要另一个钩子——一个返回 MP4 流的函数：

```js
window.__ticktoonExport = (options) => exportFilm(film, { three, ...options });
```

宿主负责把流收成 Blob、POST 回本地端口、流式写盘——页面不需要知道文件在哪。
大文件不走 CDP：`/file` 端点直接把请求体 pipe 到目标文件，宿主堆里不留整段视频。

## 命令

| 命令 | 作用 |
| --- | --- |
| `init [目录] [--force]` | 生成 `film.ts` / `ticktoon.json` / `tsconfig.json` / `ticktoon.env.d.ts` / `ticktoon.resources.d.ts` / `AGENTS.md`，幂等 |
| `preview` | 打开预览窗口，监听项目文件自动重载 |
| `shot <时间...> [--out=]` | 每帧存一张 PNG，输出路径、尺寸、页内耗时 |
| `sheet <时间...> [--columns=] [--cellWidth=]` | 页内拼联系表，回传一张 JPEG |
| `render [--out=file.mp4]` | 整片渲染并直接写 MP4（`export` 是同义命令） |
| `open [--url=] [--headless]` | 只打开或复用宿主浏览器 |
| `reload` | 让页面重载；浏览器不重启 |
| `status` | 端口、版本、profile 路径、当前项目 |
| `close` | 关浏览器（下一条命令会重新拉起） |
| `reap` | 清掉已失效的状态记录 |

`shot` / `sheet` / `render` 结束后只断开 CDP 连接，**不关浏览器**。这是复用成立的前提。

## 环境变量

| 变量 | 作用 |
| --- | --- |
| `TICKTOON_URL` | 手写页面模式下使用的地址，缺省 `http://127.0.0.1:5180/` |
| `TICKTOON_HOME` | 状态与 profile 的根目录，缺省 `~/.ticktoon` |
| `TICKTOON_CHROME_PATH` / `CHROME_PATH` | 指定 Chrome 可执行文件 |

## 和 skill 的区别

`ticktoon-skill` 的 `stills.mjs` 每次截帧都 `launchChrome()` 起一个 `mktemp` profile，
close 没走到就留下进程和目录。宿主层把这件事反了过来：**常驻一个实例，按需连接**。
清理逻辑归引擎，不再依赖调用方记得 `taskkill`。

同理，静态服务也从"调用方自己起一个 vite"变成宿主的一个 loopback 端口：
服务随会话出现、随会话消失，不会留下一堆没人管的 node 进程。
