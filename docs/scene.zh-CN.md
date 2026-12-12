# Ticktoon 场景编写

[English](scene.md) | **简体中文**

规范条文见 [`spec/v1.0.md`](spec/v1.0.zh-CN.md) 第 6 节。本文是它的实用版：场景作者实际要写什么，以及哪些写法会让导出出问题。

## 1. 执行模型

场景的 `code` 字段是**函数体**，不是函数。宿主按 `new Function('ctx', 'api', code)` 编译，每请求一帧调用一次。

```js
ctx.fillStyle = '#263E48';
ctx.fillRect(0, 0, api.W, api.H);
```

- 两个参数：`ctx`（Canvas 2D）和 `api`。
- 返回一个函数，它就成为之后每一帧的绘制函数（见第 5 节）。返回 Promise 会抛错——帧计算必须同步。
- 你的代码执行前，画布已被清空并填充 `background`；`ctx` 外层有 `save()` / `restore()`。
- 帧与帧之间不保留任何状态。每帧都是从 `api.t` 出发的全量重绘。

每次都画完整一帧。没有增量绘制，没有保留式场景树，没有局部失效。

## 2. 坐标与像素

一律使用 `api.W` 和 `api.H`。不要读 `ctx.canvas.width` / `height`。

场景画布按逻辑尺寸 × 宿主的 `renderScale` 分配以做超采样，上下文变换已经设好缩放。倍率由宿主决定、场景看不到：预览是 1，导出超采样到 2（超到 4K 像素面积为止），宿主不指定就是 1。`api.W` / `api.H` 报的是逻辑尺寸，按逻辑单位绘制在任何渲染比例下都落点正确。读画布真实尺寸会拿到一个更大的数字，导致所有东西悄悄偏移。

把 `background` 设为 `'transparent'` 可跳过背景填充，保留透明度——透明 3D 图层要靠它让先画的 2D 内容透出来。

## 3. 随机

`api.rng()` 每帧返回一个新的生成器，从 `api.seed` 重新开始。序列只取决于种子，与之前渲染过多少帧无关。

也就是说，随机值是**实体的固定属性**，不是随时间推进的值。按固定顺序消费，运动由 `api.t` 推导：

```js
const r = api.rng();
for (let i = 0; i < 200; i += 1) {
  const x = r() * api.W;          // 第 i 个粒子的固定位置
  const y = r() * api.H;
  const phase = r() * Math.PI * 2;
  const drift = Math.sin(api.t * 2 + phase) * 12;
  ctx.fillRect(x, y + drift, 3, 3);  // 运动来自 t
}
```

改动循环顺序或增删一次 `r()` 调用，其后所有实体的取值都会变。消费顺序要当成契约来维护。

不要用 `Math.random()`。它每帧从不同状态起算，粒子会闪烁，同一份 composition 导出两次得到两个不同的视频文件。

## 4. Cue

`api.cues` 是**相对本场景**的对白 cue，永远不是相对 composition 的。每个 cue 有 `text`、`start`、`end`，以及 `chars`——每个字符带自己的 `start` / `end`，供卡拉 OK 类效果使用。没有词级时间戳的来源给空 `chars` 数组，不要伪造时间。

字幕的布局、样式、断行和动画都是创作代码。引擎没有主题系统，也没有字幕渲染器。

## 5. Three

Three 不是另一种场景类型。3D 区域是同一个 Canvas 场景里的元素，建立一次即可。

```js
// 顶层：资源预加载后执行一次
const hero = api.three({ rect: { x: api.W * 0.55, y: 80, width: api.W * 0.4, height: api.H - 160 } });
const mesh = new api.THREE.Mesh(geometry, material);
hero.scene.add(mesh);

return (ctx, api) => {           // draw：每帧执行
  mesh.rotation.y = api.t * 0.6;
  hero.draw(ctx);
};
```

- `api.three({ rect })` 返回一个带自己 scene 和 camera 的图层。相机宽高比来自 rect，所以 3D 面板像普通元素一样参与构图，不需要手动偏相机。
- `draw(ctx)` 就地渲染并按画序合成。在它之前画的在下面，在它之后画的在上面。
- 一个 composition 仍然只有一个 `WebGLRenderer`。各图层通过 viewport 和 scissor 复用它，十个 3D 面板也只占一个 WebGL 上下文。
- `api.renderer` 就是这台 renderer。调色、阴影、像素比在那里设，设了就一直在：一份 composition 一台 renderer，所有图层、所有场景共用。
- `rect` 缺省为整个场景。全幅图层加 `background: 'transparent'`，就是「3D 背景在 2D 内容之下」。
- 场景上要声明 `needs: ['three']`。没有它，`api.THREE` 是 `undefined`，`api.three()` 直接抛错。

### 5.1 多个 3D 面板

每次调用都是一个独立图层、独立相机。解剖图那种「三个零件、三个角度、三条标注」就是这样：

```js
const parts = [0, 1, 2].map((i) => {
  const layer = api.three({
    rect: { x: 120 + i * 560, y: 260, width: 520, height: 520 },
    fov: i === 1 ? 50 : 34,
  });
  layer.scene.add(buildPart(api, i));
  return layer;
});

return (ctx, api) => {
  for (const layer of parts) layer.draw(ctx);
  parts.forEach((layer, i) => label(ctx, layer.rect, `零件 ${i + 1}`));
};
```

### 5.2 把图片和文字贴到 3D 表面

资源和 Canvas 共用，预加载好的图像本身就是纹理源：

```js
const logo = new api.THREE.Texture(api.img('logo'));
const panel = api.canvas(1024, 256);            // 逻辑尺寸；实际像素是倍率后的尺寸
const texture = new api.THREE.CanvasTexture(panel.canvas);

return (ctx, api) => {
  const p = panel.ctx;                          // 坐标系已按逻辑尺寸建立
  p.clearRect(0, 0, panel.width, panel.height);
  p.font = '600 96px Inter, sans-serif';
  p.fillText('转子 42', 24, 120);               // 字体在这里生效
  texture.needsUpdate = true;
  hero.draw(ctx);
};
```

文字进入 3D 表面只有 `api.canvas()` 这一条路，因为字体渲染归 Canvas 2D 管。画布在初始化时建一次，每帧重画内容，不要每帧新建。

`api.canvas()` 只接受逻辑尺寸，超采样倍率留在引擎内部。`panel.ctx` 已经建好变换，`panel.width` / `panel.height` 就是你传进去的数，贴回场景用 `panel.blit(ctx, x, y)`（按逻辑尺寸贴，源像素与目标像素一一对应）。`panel.canvas` 是原生画布，只在传 `CanvasTexture` 这类需要像素尺寸的场合使用。清空请用 `clearRect(0, 0, panel.width, panel.height)`，不要重置 `panel.ctx` 的变换。

### 5.3 代价

- 每个图层是一次渲染加一次区域大小的 `drawImage`。三个 3D 面板大致三次渲染，40ms 帧预算依然有效。
- 初始化阶段不能调 `draw()`：图层跨帧存在，每帧建会泄漏。
- 随机语义不变：`api.rng()` 仍然每帧重置，3D 状态必须是 `api.t` 的纯函数。

## 6. 场景里的实拍素材

实拍素材是场景资源，不是时间轴对象。声明出来，然后读当前帧：

```json
"resources": [{ "type": "video", "name": "foot", "src": "…/clip.mp4", "start": 2.0 }]
```

```js
return (ctx, api) => {
  const f = api.video('foot');        // 在 draw 里读，每帧
  if (f) {
    ctx.save();
    ctx.beginPath();
    ctx.arc(320, 240, 180, 0, Math.PI * 2);
    ctx.clip();                        // 摆哪、怎么裁、遮罩成什么形状，全归你
    ctx.drawImage(f, 140, 60, 360, 360);
    ctx.restore();
  }
  ctx.fillStyle = '#fff';
  ctx.fillText('第 3 分钟', 96, 140);
};
```

- 帧必须**在 draw 函数里读**。在初始化阶段读一次，它会永久停在 `t = 0`——那是一张已解码的图，不是活的元素。
- 返回 `null` 表示宿主还没发布这一时刻的帧。跳过这次绘制就行，不要抛错。
- `start` 是源内偏移。同一个文件要跨镜头接着放时，把它和场景自身的偏移加起来。
- 帧是 `CanvasImageSource`，所以也能当纹理：每帧 `tex.image = f; tex.needsUpdate = true`。`VideoTexture` 是给 `<video>` 元素用的，这里不适用。
- 资源视频没有声音。声音放到 composition 的 `audio` 事件表里。

同一个文件需要跨场景连续时——口播原片、长背景——在每个场景里各声明一次，用 `start` 接着上一场停下的位置往下读。解码后的文件按素材源缓存，所以解码器和网络传输都只发生一次。

## 7. 自查清单

以下每一条都会破坏导出的可复现性——同一份 composition 第二次导出与第一次不同：

- `Math.random()`——每帧从新状态起算。
- `Date.now()` / `performance.now()`——帧间时序取决于机器负载，编码速度会渗进动画速度。
- 用帧计数累加（`frame += 1`）代替 `api.t`。
- 绘制体之外、跨帧累加的变量。
- 帧计算期间 `fetch` / 设 `img.src` / `await`。资源应写进 `resources` 声明。
- `setInterval` / `requestAnimationFrame`——时间由宿主驱动，不由场景驱动。

## 8. 引擎不提供什么

几何、缓动、布局、调度、文字测量和样式助手属于编译期工具包。它们可以在进入引擎前前置到 `code` 里，但不是引擎 API。缺什么就补在编译器里，不要往 `api` 上加。
