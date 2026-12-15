# ticktoon 项目

影片就是一个函数：`film.ts` 里的 `export function tick(frame)` 决定第 `frame` 帧画什么。
没有场景时间轴、组件树或 scene；文件音频和字幕 cues 统一放在 `timeline.json`。

## 风格不是 demo 默认值

自带的 `film.ts` 是 Ticktoon 自己的技术演示，不是必须沿用的视觉规范。除非用户明确要求这种青色科技风，否则根据主题和用户 brief 重新设定配色、字体、构图、节奏与文案；不要只替换标题就保留整套 demo 外观。不需要的示例旁白和 `timeline.json` cues 也要替换或删除。用户没有给风格时，选择与主题匹配的方向，而不是照搬 demo。

## 命令

| 目的 | 命令 |
| --- | --- |
| 类型与合成编译检查 | `npm run check`（`tsc --noEmit` + 多文件编译，不启动浏览器） |
| 刷新工作台 | `npx ticktoon reload`（改完代码后主动刷新；shot/render 也会重新编译） |
| 截几帧自查 | `npx ticktoon shot 0.5 3 7.5` → `.ticktoon/shots/*.png` |
| 拼联系表 | `npx ticktoon sheet 0 2 4 6 8 --columns 3` → 一张 jpg |
| 出片 | `npx ticktoon render --out out/film.mp4` |
| 生成旁白/字幕 | `npm run voice -- --write`（Node + Edge TTS，读 `narration.txt`） |
| 读圈注 | `npx ticktoon feedback --json` |

同一时刻只有一个 active 项目工作台，切换项目会停止旧编辑器服务。`shot` / `sheet` 发现 workbench 未运行时会自动后台启动并保留，后续 `shot` / `render` 直接复用；`render` 只复用已有 workbench，不会主动创建。`feedback` 只读写 `.ticktoon/` 里的标注和截图索引，不需要浏览器；`npx ticktoon close` 会停止当前 workbench 并关闭浏览器。

以上命令默认在项目根目录执行。从父目录运行时，给 `shot` / `sheet` / `render` / `feedback` 加 `--project <目录>`；省略时也会使用当前 active 工作台项目。

没有文件 watcher。改完 `film.ts` 或 `timeline.json` 后，给人看就运行 `npx ticktoon reload`；继续跑 `shot` / `render` 会自动重新编译，不需要重启浏览器或服务。

`narration.txt` 一行一句旁白，对应一条字幕。`npm run voice` 用内置的 Node Edge TTS 客户端（仅依赖 `ws`）生成 `assets/narration/` 和 `voice.timeline.json`；加 `--write` 才会替换 `timeline.json` 里的旁白和 cues。Edge 返回真实 WordBoundary，词内字符均分。默认项目已经带一份可播放的旁白，不跑 TTS 也能出片。

## 圈注反馈

用户可能在工作台圈注。收到“处理圈注”后：

1. 运行 `npx ticktoon feedback --json`，读未处理的 items；
2. 用 Read 打开每条的 `snapshotPath` 图片，结合 `time` / `frame` / `text` 定位问题；
3. 修改 `film.ts`；
4. 处理完后运行 `npx ticktoon feedback resolve <id>`。

不要删除 `.ticktoon/annotations.json`，也不要把已解决圈注当成未处理。默认查询只返回 `open` 条目。

## 类型就是说明书

`ctx` / `api` / `audio` 三个自由变量的类型来自 `ticktoon/film`：

```ts
import type { FilmApi } from 'ticktoon/film';
```

写错成员名、参数类型或资源名时 `npx tsc --noEmit` 立刻报出来，比跑一次 render 便宜得多。
完整成员清单在 `node_modules/ticktoon/dist/film/code-film.d.ts`。
往 `ticktoon.json` 加了资源后，运行 `npx ticktoon init` 刷新 `ticktoon.resources.d.ts`，不会覆盖已写好的 film/config。

## 多文件组织

短片可以只写 `film.ts`；内容变长或有多个视觉模块时主动拆分，不要把所有绘制代码堆在一个文件里：

```text
film.ts                 组合根：tick(frame) 调用各绘制模块
lib/theme.ts            配色、字体、常量、纯 easing / 数学函数
components/title.ts     标题、图表、背景等绘制函数
```

- 用相对路径 import 本地 `.ts` 模块，例如 `import { drawTitle } from './components/title.ts';`。
- 模块只负责纯计算和绘制；把 `api` 或需要的参数显式传给函数，时间仍使用 `api.t`。
- **文件只是代码组织，不是 scene。** 不要给每个文件或组件建立独立播放头、本地进度、累计状态或生命周期，也不要在模块顶层访问 `api.t`。
- 所有本地 `.ts` 都会参与编译；不能引入运行时 npm 包，`import type { FilmApi } from 'ticktoon/film'` 这类类型导入会被擦除，`*.d.ts` 不参与运行时。
- 拆分后运行 `npm run check`：底层会递归收集本地模块并合成单个 bundle，不需要手动合并文件，也不会启动浏览器。

## GLB / 3D

标准 GLB 优先用一行式 `api.model`，不要自己写 fetch、GLTFLoader 或资源缓存：

```ts
api.model('assets/scene.glb', {
  rect: { x: 0, y: 0, width: api.W, height: api.H },
  fov: 35,
  camera: { position: [4, 3, 8], lookAt: [0, 1, 0] },
  position: [0, 0, 0],
  rotation: [0, api.t * 0.4, 0],
  scale: 1,
  animation: 0,
  start: 0,
  loop: true,
});
```

- 模型放在 `assets/`，路径必须是 `assets/...` 字面量；**`api.model` 不需要在 `resources` 里声明**，编译器会检查文件是否存在。
- 推荐使用自包含的 `.glb`。省略 options 时会自动取景；常用项有 `rect` / `fov` / `camera` / `position` / `rotation` / `scale` / `animation` / `start` / `offset` / `speed` / `loop`，完整类型见 `ModelOptions`。
- `animation` 是 clip 名称或序号；省略时显示模型的静态/当前状态。`start` 是 clip 在影片绝对时间中的起点。
- `api.model` 只能在帧执行期间调用；首次加载会自动中断当前帧并重试，不要自行等待或轮询。
- 只有自定义材质、shader、多个模型共享同一个 3D 场景等高级需求，才使用 `api.THREE` + `api.three(key)`。`key` 必须稳定，同一 layer 只创建一次。

## tick(frame) 的硬规则

1. 时间只能由 frame 推导：`t = frame / api.fps`。禁止 `Date.now()`、`performance.now()`、`setTimeout`、`requestAnimationFrame`。
2. 每帧必须是纯函数：同一个 frame 必须画出同样的像素。
3. 不能有模块级可变状态（`let n = 0` 会被拒绝）。常量、纯函数、句柄可以放模块级。
4. 不能用 `Math.random()`。要随机用 `api.random()`——零参数，每次调用返回一个 0..1 的数，可重放。
5. `api` / `audio` 只能在 `tick` 内部使用；模块顶层访问 `api.t` 会被拒绝。
6. `api.image('x')`、`api.data('x')`、`api.video('x', t)` 里的名字和字体资源必须先在 `ticktoon.json` 的 `resources` 声明；`api.model('assets/x.glb')` 是例外，直接传路径。
7. 不能引入运行时 npm 包；`import type` 类型导入可以。本地模块用相对路径，必须写成 TypeScript：`'./lib/ease'` 或 `'./lib/ease.ts'`，不能用 `.js/.mjs/.mts`。

以上七条都有对应的编译期诊断，报错会直接写出应该改成什么。

## 随机数

`api.random()` 就是一个可重放的 `Math.random`：零参数，每次调用返回下一个 0..1 的数。同一帧内第 n 次调用永远是同一个值（每帧游标归零），所以星星位置、粒子色相、固定相位跨帧恒定，seek / 截帧 / 导出都一致。

- 随手调用即可，不需要 id、不需要编号：`api.random() * W`、`api.random() * 360`。
- 随机值由**调用顺序**决定。在中间插入一次 `api.random()` 会让后面的值顺移——要小心别在循环中途多加调用。
- 随机只负责"固定的不规则值"。要让东西动起来用 `api.t` 的数学函数：`0.5 + 0.5 * Math.sin(api.t * 3 + phase)`，其中 `phase = api.random() * Math.PI * 2`。不要用随机模拟连续运动。

## 改尺寸和时长

`ticktoon.json` 里的 `width` / `height` / `fps` / `duration`。`fps` 必须整除 48000
（音频按帧切块），30 / 25 / 24 / 60 都安全。

## 资源

图片、data、视频和字体把文件放 `assets/`，然后在 `ticktoon.json` 里声明：

```json
"resources": [{ "type": "image", "name": "logo", "src": "assets/logo.png" }]
```

之后就能在 `tick` 里 `api.image('logo')`，名字写错编辑器会提示。GLB 不走这套按名字读取的声明，直接把 `assets/scene.glb` 路径传给 `api.model`。

## 声音

文件音频和字幕时间轴放在 `timeline.json`，`src` 写项目相对路径：

```json
{
  "audio": [
    { "src": "assets/bgm.mp3", "at": 0, "duration": 10, "role": "bgm", "volume": 0.4 },
    { "src": "assets/voice.mp3", "at": 1.2, "duration": 3.1, "role": "narration" }
  ],
  "cues": [
    { "text": "第一句字幕", "start": 1.2, "end": 3.4 }
  ]
}
```

- `duration` 可省略，默认到影片结尾。
- cue 的 `chars` 可省略；需要逐字高亮时再提供。
- 代码当场合成的声音仍用 `audio.sfx('pcm', { data, rate, gain, pan, loop, dur })`。
- 不要用 `api.data()` 读音频文件自己解码；文件音频统一走 `timeline.json`。
