# ticktoon 项目

影片由 `film.ts` 和 `scenes/` 下的普通绘制函数组成，最终编译成一个 `tick(frame)`。
没有独立 Scene 生命周期、场景时钟或组件树；文件音频和字幕 cues 统一放在 `timeline.json`。字幕是否逐字、横屏或竖屏、位置和视觉样式由素材能力与用户 brief 决定，不要设成固定限制。

`starter/scenes/scene1.ts` 故意不提供配色、排版、装饰或动画默认值。根据用户的主题、素材和风格 brief 建立视觉，不要从示例项目照搬风格。

这份契约在引擎里（`node_modules/ticktoon/docs/AGENTS.md`），随引擎版本更新；项目里的 `README.md` 只是指向它的短说明，不用另找副本。

## 命令与默认工作流

| 目的 | 命令 |
| --- | --- |
| 类型与合成编译检查 | `npm run check`（`tsc --noEmit` + 多文件编译，不启动浏览器） |
| 只编译、不截图 | `npx ticktoon compile`（合成编译 + 资源检查；`--out film.js` 输出合成结果，供 CI 或上层应用接入） |
| 刷新工作台 | `npx ticktoon reload`（改完代码后主动刷新；shot/render 也会重新编译） |
| 全局联系表 | `npx ticktoon sheet --evenly 5 --columns 3` → 把片长等分 5 段、取每段中点，输出一张 jpg |
| 细节截图 | `npx ticktoon shot 0.5 3 7.5` → `.ticktoon/shots/*.jpg`（只用于用户点名某个时间点或排查具体问题，不用于日常自检；JPEG q0.92，需要无损加 `--png`） |
| 出片 | `npx ticktoon render`（仅用户明确要求导出 MP4 时；默认由用户在工作台点导出按钮）。不带 `--out` 时落到 `.ticktoon/exports/<项目名>-<时间戳>.mp4`；需要更高画质时加 `--quantizer 16`（0–51，越小越清晰，默认 20）或 `--bitrate 10M`（目标码率，二选一） |
| 生成旁白/字幕 | `npm run voice -- --write`（读 `narration.txt`） |
| 读圈注 | `npx ticktoon feedback --json`；改完用 `feedback resolve <id>`，决定不改用 `dismiss <id>`，确认要删才用 `delete <id>` |
| 打开工作台 | `npx ticktoon workbench`（本地弹窗）；agent/宿主面板用 `npx ticktoon workbench . --no-open`（不弹窗口，输出 URL） |
| 刷新项目脚手架 | `npx ticktoon init`（幂等：只补缺失文件、刷新 `ticktoon.resources.d.ts` 和 `README.md`；`--force` 会连 `film.ts` 一起重置，已有作品时不要用） |
| 关闭工作台 | `npx ticktoon close`（仅在用户明确要求或排障时） |

### 视觉自检

自检最多一张粗的 `sheet`：看完、判断要不要修、修完直接交付。读图很贵，不要为了确认画面反复读图。

1. 写完或改完影片，运行 `npx ticktoon sheet --evenly 5 --columns 3`，用 Read 看整张图一次。要指定时间点就在同一次调用里传：`npx ticktoon sheet 0 2 4 6 8 --columns 3`。
2. 有没有明显问题（文字溢出、黑帧、元素错位、字幕被裁、时间点对不上等）、要不要修、怎么修，都由你自己判断；没有规则清单。
3. 修完不再出图复核，直接运行 `npx ticktoon reload`，按「工作台使用边界」把预览交给用户。
4. 除这一次 `sheet` 外不要读图：不要用 `ViewImage` 或 Read 去看 `assets/` 里的原图、封面和素材，不要用 ffmpeg 等方式从 `out/*.mp4` 抽帧再读，不要逐张跑 `npx ticktoon shot`，也不要在自定义脚本里拼联系表来逐镜检查。用户明确说“不用 sheet / 直接渲染”时，渲染完直接交付，不再抽帧自检。
5. 之后的修改由用户在工作台的文字反馈或圈注驱动，按「圈注反馈」流程处理；不要自己再开一轮自检。

### 命令运行环境

- 命令默认在项目根目录执行；从父目录运行时，给 `shot` / `sheet` / `render` / `feedback` 加 `--project <目录>`。
- `shot` / `sheet` / `render` 每次在一次性无头 Chrome（`--headless=new`、临时 profile，命令结束即关闭并删除）中运行：不弹窗口，不占用共享宿主浏览器，不依赖也不会关闭正在运行的 Studio。
- `feedback` 只读写 `.ticktoon/` 中的圈注和截图索引，不需要浏览器。
- 没有文件 watcher。改完代码后，给人看就运行 `npx ticktoon reload`；继续运行 `shot` / `render` 会重新编译。

### 工作台（Studio）

| 方面 | 规则 |
| --- | --- |
| 进程模型 | 单个常驻 Studio 服务所有项目。任何 `workbench` 调用都复用它并原地切到目标项目，不另起、不关闭旧服务。 |
| 浏览器 | 默认复用共享有头 Chrome 并弹窗；`--no-open` 改用私有的一次性无头 Chrome，不弹窗口，只打印 URL。 |
| 复用刷新 | 带目录复用走与 `reload` 相同的 CDP 通道：切项目整页重载新项目，同项目就地重建影片并保留播放位置，无需用户手动点刷新。 |
| 刷新边界 | 自动刷新只覆盖 Ticktoon 受管 Chrome。标签页关闭或页面在别的浏览器打开时，只返回 URL 并提示手动刷新，**绝不新开 Chrome**。 |
| 项目切换 | 也可用 Studio 顶栏下拉框切换，圈注和素材随之切换。 |
| 省略目录 | `workbench` 不带目录时：没有活跃 Studio 先打开空 Studio，由用户在页面下拉框选项目；已有 Studio 只复用、保持当前项目不变。 |
| 项目列表来源 | 扫描 `npx ticktoon config --projects-root <目录>` 配置的父目录。未配置则取当前项目父目录，空 Studio 无项目时取当前目录。 |
| 命令行显式项目 | `npx ticktoon workbench <目录>` 可打开父目录之外的任意 ticktoon 项目（如仓库内的 `playground/demo`）；此时下拉框临时补上该项，父目录设置不变。页面下拉框切换仍只限父目录内。 |
| 端口 | 固定 3473，占用则顺延。 |

`workbench --status` 只探测、不启动，输出 JSON：

| 字段 | 含义 |
| --- | --- |
| `active` | 是否已有活跃 Studio |
| `url` | 页面地址 |
| `dir` | 当前显示的项目；空 Studio 未选项目时为空串 |
| `pid` | Studio 进程号；排查故障、确认是否还活着时用 |
| `headless` | `false` 是用户手动开的有窗口 Studio；`true` 是 agent 起的无头工作台 |

交付方式与 `headless` 无关：**始终只把 `url` 文本返回用户，由用户自己点开或粘到浏览器**。不要打开宿主预览面板或侧边栏，也不要替用户新开浏览器窗口——用户手上可能已经有同地址的标签页，代开就会出现两块视图。`headless=true` 只说明页面在私有的一次性无头 Chrome 里，用户手里的旧标签页可能已经失效，交付时顺带说一句“用这个新地址”。只有用户明确说“在面板里打开”时才打开面板。

### 工作台使用边界

- 默认交付 Studio 预览而不是直接出 MP4：完成上面的一次 `sheet` 自检后按工作台规则把预览交给用户，由用户在工作台查看、圈注并自行点击导出按钮导出。只有用户明确要求导出 MP4 时，才运行 `npx ticktoon render`；默认产物在 `.ticktoon/exports/`，用户指定了文件名才加 `--out`。
- 提供预览或圈注前，先运行 `npx ticktoon workbench --status`；若 `url` 显示的不是当前项目，用 `npx ticktoon workbench .` 原地切换。`active=false` 时用宿主托管的后台任务运行 `npx ticktoon workbench . --no-open`（绑定固定端口 3473、占用顺延），把打印的 URL 文本交给用户，不代开面板；不要把存活寄托在 `--detach` 上。
- 地址以 `--status` 或命令输出为准；工作台用固定端口 3473，重启后通常不变（被占用会顺延）。
- **导出后不要执行 `npx ticktoon close`，也不要主动停止后台工作台**；只有用户明确要求关闭或排查故障时才关闭。
- 服务停止后，页面上的导出、圈注等操作会提示断开，应重启工作台并把新地址交给用户。

## 项目结构与素材位置

按下面的职责放置文件，不要另建含义重复的顶层目录：

| 路径 | 放什么 | 引擎如何使用 |
| --- | --- | --- |
| `film.ts` | 唯一调度入口：组合 `sceneN`、计算全局转场 | 编译后的 `tick(frame)` 入口 |
| `scenes/scene1.ts`、`scene2.ts` | 按时间顺序组织的绘制函数 | 由 `film.ts` 相对路径 import，合并进同一个 film |
| `shared.ts`（按需） | 多个场景复用的常量、纯函数、类型 | 普通本地 TS 模块；不是必需的一层 |
| `assets/images/` | PNG / JPG / WebP 等图片 | 在 `ticktoon.json` 声明为 `image`，用 `api.image(name)` 读取 |
| `assets/fonts/` | WOFF2 / TTF 字体 | 声明为 `font`，`ctx.font` 使用资源的 `name` 作为 family |
| `assets/glb/` | GLB / GLTF 模型 | 不写 resources，直接 `api.model('assets/glb/scene.glb')` |
| `assets/video/` | 视频素材 | 声明为 `video`，用 `api.video(name, sourceTime)` 读取指定源时间帧 |
| `assets/data/` | 键盘录音、二进制表、原始 JSON/CSV 字节 | 声明为 `data`，用 `api.data(name)` 取得 `Uint8Array`；引擎不自动解析格式 |
| `assets/audio/bgm/` | 背景音乐 | 在 `timeline.json` 的 `audio` 中登记，`role` 为 `bgm` |
| `assets/audio/narration/` | 旁白音频；voice 脚本默认输出到这里 | 在 `timeline.json` 中登记，`role` 为 `narration` |
| `assets/audio/sfx/` | 外部音效文件 | 在 `timeline.json` 中登记，`role` 为 `sfx`；代码即时合成仍可用 `audio.sfx()` |
| `subtitles/` | SRT / VTT / 校对稿等字幕工作文件 | **不会自动解析或加载**；最终字幕必须写入 `timeline.json` 的 `cues` |
| `narration.txt` | 旁白源文本，一行一句 | 供 `npm run voice` 生成音频和 cues |
| `timeline.json` | 最终音频事件与字幕 cues | 项目启动时加载；`src` 使用项目相对路径 |
| `poster.jpg` | 作品封面（项目根一层，不放 `assets/`） | `bundle` 打包时复制进索引；工作台的「把当前帧设为封面」会写这个文件 |
| `scripts/` | voice / edge-tts 等项目便捷脚本 | 由 npm scripts 或 Node 直接运行，不参与影片打包 |
| `out/` | 可选的导出目录 | 只是 `render --out out/film.mp4` 的输出位置；不指定 `--out` 时产物在 `.ticktoon/exports/` |
| `.ticktoon/` | 截图、圈注、日志等运行产物 | 工具自动生成；不要手写 annotations 或把它当源码 |

`ticktoon.json` 的 `resources` 示例：

```json
"resources": [
  { "type": "image", "name": "logo", "src": "assets/images/logo.png" },
  { "type": "font", "name": "Display", "src": "assets/fonts/Display.woff2" },
  { "type": "data", "name": "keyboard", "src": "assets/data/keyboard.bin" },
  { "type": "video", "name": "clip", "src": "assets/video/clip.mp4" }
]
```

GLB 是例外：把文件放进 `assets/glb/`，然后直接调用 `api.model('assets/glb/scene.glb')`。增加或修改 `resources` 后运行 `npx ticktoon init` 刷新 `ticktoon.resources.d.ts`；已有 film/config 不会被覆盖。

## 圈注反馈

用户可能在工作台圈注。收到“处理圈注”后：

1. 运行 `npx ticktoon feedback --json`，读未处理的 items；
2. 用 Read 打开每条的 `snapshotPath` 图片，结合 `time` / `frame` / `text` 定位问题；
3. 修改 `film.ts` 或对应的 `scenes/*.ts`；
4. 处理完后运行 `npx ticktoon feedback resolve <id>`；判断为不需要改动的用 `dismiss <id>`，只有用户明确要求删除才用 `delete <id>`。

不要删除 `.ticktoon/annotations.json`，也不要把已解决圈注当成未处理。默认查询只返回 `open` 条目。

## 类型与 API

`ctx` / `api` / `audio` 是注入的全局自由变量，类型来自 `ticktoon/film`。需要在模块中显式引用类型时：

```ts
import type { FilmApi } from 'ticktoon/film';
```

写错成员名、参数类型或资源名时，`npx tsc --noEmit` 会报告。完整签名以 `node_modules/ticktoon/dist/film/code-film.d.ts` 和相关类型文件为准。

## 多文件与 scenes：运行时规则

### 目录与命名

场景文件按时间顺序命名为 `scene1.ts`、`scene2.ts`、`scene3.ts`；只有一个段落时也保留 `scene1.ts`，不要另搞“单文件模式”。

```text
film.ts               唯一调度入口：组合 scene1 / scene2 / ...，计算全局转场
scenes/scene1.ts      第 1 段的绘制函数
scenes/scene2.ts      第 2 段的绘制函数（按需增加）
shared.ts             可选：多个场景确实复用时才提取的普通本地模块
```

不预设 `components/` 或 `Scene` 接口。`shared.ts` 不是必需的，只有出现真实复用才创建。

### 只有一个 film，不是多个场景实例

编译器会把所有本地 `.ts` 模块物理合并成**一个 bundle**。运行时只有一个 Player、一个 Canvas、一份 `ctx`、一份 `api`、一份 `audio`，每帧只调用一次最终的 `tick(frame)`。

因此：

- `scene1.ts` / `scene2.ts` 是**同一 film 内的普通函数模块**，不是独立场景、独立 Player 或独立时间轴；
- 它们共享同一个 `ctx` / `api` / `audio`。在函数内直接使用全局 `api.t`、`api.W`、`api.image()`、`ctx`、`audio` 即可；把 `api` 作为参数传递也只是传递同一个对象，不会创建新上下文；
- 模块之间可以用普通 ESM `export` / `import` 共享 `const`、类型、纯函数和确定性数据；
- `api.canvas()`、`api.three(key)`、`api.model(src)` 由引擎按尺寸/key/src 复用；多个场景可以共享这些句柄，但不要各自 dispose 引擎管理的对象。

### film.ts 负责调度和转场，scene 文件负责绘制

`film.ts` 显式 import 各场景并调用。不要用动态 import、场景注册表或每帧重新创建模块：

```ts
import { drawScene1 } from './scenes/scene1.ts';
import { drawScene2 } from './scenes/scene2.ts';

export function tick(frame: number): void {
  const t = api.t;

  // 转场由绝对时间推导；不要保存 p 或上一帧状态。
  const p = Math.min(1, Math.max(0, (t - 3.6) / 0.8));

  ctx.globalAlpha = 1 - p;
  drawScene1();

  ctx.globalAlpha = p;
  drawScene2();

  ctx.globalAlpha = 1;
}
```

每个 scene 只画当前绝对帧需要的内容。转场是 `api.t` 的纯数学函数，可以在两个场景的重叠区间做透明度、位移、遮罩等混合，**不存在 enter / exit / dispose 生命周期**。

### 禁止跨帧可变场景状态

不要在模块顶层或闭包里保存播放头、上一帧时间、场景是否进入、累计位置、临时进度等可变状态。seek、截帧、重试和导出都必须得到同一画面。

- 允许：模块顶层 `const` 常量、纯函数、确定性数据表；
- 允许：本帧计算出的值通过函数参数显式传给其他场景；
- 禁止：模块级 `let`、跨帧累加、读取上一帧结果来推进当前帧；
- 禁止：给每个场景建立独立时钟、帧计数、本地时间或生命周期；
- 不要在模块顶层访问 `api.t` / `api.frame` / 资源读取；顶层初始化只做与帧无关的常量和纯数据。

### 编译约束

- 本地模块使用相对路径和 `.ts` 后缀，例如 `'./scenes/scene1.ts'`；
- 不能引入运行时 npm 包；`import type { FilmApi } from 'ticktoon/film'` 会被擦除，`*.d.ts` 不参与运行时；
- 不需要手动合并文件。运行 `npm run check` 会执行 `tsc --noEmit` 和 `ticktoon compile`，后者递归收集本地模块并合成单个 bundle，不启动浏览器。

## GLB / 3D

标准 GLB 优先用一行式 `api.model`，不要自己写 fetch、GLTFLoader 或资源缓存：

```ts
api.model('assets/glb/scene.glb', {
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

- 模型放在 `assets/glb/`，路径必须是 `assets/...` 字面量；**`api.model` 不需要在 `resources` 里声明**，编译器会检查文件是否存在。
- 推荐使用自包含的 `.glb`。省略 options 时会自动取景；常用项有 `rect` / `fov` / `camera` / `position` / `rotation` / `scale` / `animation` / `start` / `offset` / `speed` / `loop`，完整类型见 `ModelOptions`。
- `animation` 是 clip 名称或序号；省略时显示模型的静态/当前状态。`start` 是 clip 在影片绝对时间中的起点。
- `api.model` 只能在帧执行期间调用；首次加载会自动中断当前帧并重试，不要自行等待或轮询。
- 只有自定义材质、shader、多个模型共享同一个 3D 场景等高级需求，才使用 `api.THREE` + `api.three(key)`。`key` 必须稳定，同一 layer 只创建一次。

### 高级 3D：自己打光、环境与材质

- `api.model('assets/glb/x.glb')` 的 layer key 就是 `'__model:assets/glb/x.glb'`。在 `tick` 里用 `api.three('__model:assets/glb/x.glb')` 取回同一个 layer 的 `scene` / `camera`，往里加灯光、环境贴图、改材质，再在同一帧调用 `layer.draw(ctx)` 重绘一次即可（2D 调用顺序决定叠加关系）。
- `api.model` 首次建 layer 时会自动加一盏 `HemisphereLight`（1.8）和一盏 `DirectionalLight`（2.4，位于 (4, 8, 6)），并按包围盒摆好相机。要自己的灯光，遍历 `scene` 把 `o.isLight` 的节点移除；`rect` / `fov` 只在 layer 首次创建时生效，之后的调用只更新 transform 与 `camera`。
- 所有 3D 层共享 `api.renderer`：首次访问时惰性创建，透明底、sRGB 输出、默认 `NoToneMapping`。在 `tick` 里设 `api.renderer.toneMapping = api.THREE.ACESFilmicToneMapping`、`toneMappingExposure`，以及 `scene.environment` / `scene.environmentIntensity` 都会直接生效。
- 宿主注入的 three 是 r180。`GLTFLoader` 支持 `KHR_materials_emissive_strength` / `transmission` / `clearcoat` / `iridescence` / `sheen` / `specular` / `anisotropy` / `volume` / `dispersion` / `ior` / `unlit`，**不支持 `KHR_materials_variants`**（模型按默认变体渲染）。材质可按 `material.name` 识别，`emissiveIntensity` 等属性可在 `tick` 里逐帧改（例如让灯亮灭）。
- `api.THREE` 与 `api.three(key)` 不属于帧作用域 API，可以在模块顶层取到（`const T = api.THREE`，`const stage = api.three('stage', { ... })` 只建一次）；`api.model(...)` 和 `api.frame/t/random/image/data/video`、`audio.sfx` 一样只能在帧执行期间调用。`api.renderer` 的读写放在 `tick` 内最稳妥。
- 摄影棚环境、逐帧灯控、自定义相机的完整示例见 `docs/engine.zh-CN.md` 的「Three.js」一节。

## tick(frame) 的硬规则

1. 时间只能由 frame 推导：`t = frame / api.fps`。禁止 `Date.now()`、`performance.now()`、`setTimeout`、`requestAnimationFrame`。
2. 每帧必须是纯函数：同一个 frame 必须画出同样的像素。
3. 不能有模块级可变状态（`let n = 0` 会被拒绝）。常量和纯函数可以放模块级。
4. 不能用 `Math.random()`。要随机用 `api.random()`——零参数，每次调用返回一个 0..1 的数，可重放。
5. `api` / `audio` 只能在帧执行期间使用：`tick(frame)` 及其调用的 scene / helper 函数内可以使用；模块顶层不行。
6. `api.image('x')`、`api.data('x')`、`api.video('x', t)` 里的名字和字体资源必须先在 `ticktoon.json` 的 `resources` 声明；`api.model('assets/glb/x.glb')` 是例外，直接传路径。
7. 不能引入运行时 npm 包；`import type` 类型导入可以。本地模块用相对路径，必须写成 TypeScript：`'./scenes/scene1.ts'` 或 `'./scenes/scene1'`，不能用 `.js/.mjs/.mts`。

以上七条都有对应的编译期诊断，报错会直接写出应该改成什么。

## 随机数

`api.random()` 是可重放的 `Math.random`：零参数，每次调用返回下一个 0..1 的数。同一帧内第 n 次调用永远是同一个值（每帧游标归零），所以星星位置、粒子色相、固定相位跨帧恒定，seek / 截帧 / 导出都一致。

- 随手调用即可，不需要 id、不需要编号：`api.random() * W`、`api.random() * 360`。
- 随机值由**调用顺序**决定。在中间插入一次 `api.random()` 会让后面的值顺移——不要在循环中途无意增加调用。
- 随机只负责固定的不规则值。连续运动仍使用 `api.t` 的数学函数：`0.5 + 0.5 * Math.sin(api.t * 3 + phase)`，其中 `phase = api.random() * Math.PI * 2`。不要用随机模拟连续运动。

## 尺寸与时长

在 `ticktoon.json` 里修改 `width` / `height` / `fps` / `duration`。`fps` 必须整除 48000（音频按帧切块），30 / 25 / 24 / 60 都安全。

同一个文件里的 `title` / `author` / `description` 是作品展示信息，只有 `bundle` 打包出的 `projects.json` 会读它们，影片本身不渲染。`title` 留空就用文件夹名（`cinematic-demo` → `Cinematic Demo`）；要写作品名、作者、一句话介绍时改这三项。

## 声音、旁白与字幕

文件音频和字幕时间轴放在 `timeline.json`，`src` 写项目相对路径：

```json
{
  "audio": [
    { "src": "assets/audio/bgm.mp3", "at": 0, "duration": 10, "role": "bgm", "volume": 0.4 },
    { "src": "assets/audio/narration/voice.mp3", "at": 1.2, "duration": 3.1, "role": "narration" }
  ],
  "cues": [
    { "text": "第一句字幕", "start": 1.2, "end": 3.4 }
  ]
}
```

- `duration` 可省略，默认到影片结尾。
- `chars` 保存逐字时间，内置 `voice --write` 默认生成；没有 `chars` 的 cue 使用整句字幕。是否采用逐字效果以及字幕排版由 TTS 能力和用户 brief 决定。
- 代码当场合成的声音使用 `audio.sfx('pcm', { data, rate, gain, pan, loop, dur })`。
- 不要用 `api.data()` 读音频文件自行解码；文件音频统一走 `timeline.json`。

### 字幕与逐字高亮

内置 `voice --write` 会为 cues 生成 `chars`，因此这条路径可以直接做逐字高亮。其他 TTS、手写 cues 或不含 `chars` 的素材没有逐字时间，按整句字幕处理即可，不要伪造或均分字符时间。

是否逐字、是否多行、横屏或竖屏、放在底部还是其他位置，都由用户要求和画面构图决定；不要把某一种字幕样式当成强制规则。用户没有明确要求时，优先采用与旁白资源匹配、清晰易读的形式。

需要逐字高亮时，在 `film.ts` 的场景绘制之后调用 `drawCaptions()`。下面是最小参考实现；没有 `chars` 的分支绘制整句，字号、颜色、位置和排版按 brief 调整：

```ts
function drawCaptions(): void {
  const cue = api.cues.find((c) => api.t >= c.start && api.t <= c.end);
  if (!cue) return;

  ctx.font = '42px "Microsoft YaHei", sans-serif';
  ctx.textBaseline = 'middle';

  if (cue.chars.length === 0) {
    ctx.textAlign = 'center';
    ctx.fillStyle = 'rgba(232, 242, 255, 1)';
    ctx.fillText(cue.text, api.W / 2, api.H * 0.86);
    return;
  }

  const chars = [...cue.text];
  ctx.textAlign = 'left';
  const widths = chars.map((ch) => ctx.measureText(ch).width);
  let x = api.W / 2 - widths.reduce((a, b) => a + b, 0) / 2;

  for (let i = 0; i < chars.length; i += 1) {
    const start = cue.chars[i]!.start;
    ctx.fillStyle = api.t >= start
      ? 'rgba(232, 242, 255, 1)'
      : 'rgba(232, 242, 255, 0.28)';

    ctx.fillText(chars[i]!, x, api.H * 0.86);
    x += widths[i]!;
  }
}
```

`narration.txt` 一行一句旁白，对应一条字幕。voice 脚本是便捷工具，不是引擎能力；**不要为了使用它而通读或修改 `scripts/voice.mjs` / `scripts/edge-tts.mjs` 的实现**。

```bash
npm run voice -- --voice zh-CN-YunxiNeural --start 0.3 --gap 0.15 --write
```

其中独立的 `--` 是 npm 的参数分隔符，后面的 `--voice` / `--write` 才是传给 `voice.mjs` 的选项。

- 输出到 `assets/audio/narration/` 和 `voice.timeline.json`；只有 `--write` 才合并进 `timeline.json`。
- 常用参数：`--voice NAME`、`--start S`、`--gap S`、`--write`、`--dry-run`、`--out-dir DIR`。
- 音色、语速、多角色或外部 TTS 不满足需求时，直接用自己的服务生成音频文件，再按 `timeline.json` 的 `audio` 格式登记；也可以用 `audio.sfx('pcm', ...)` 现场合成。引擎只关心音频何时响，不关心它如何生成。
