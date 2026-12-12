# Ticktoon Scene Authoring

[简体中文](scene.zh-CN.md) | **English**

The normative contract is [`spec/v1.0.md`](spec/v1.0.md) §6. This page is the practical companion: what a scene author actually writes, and which mistakes break export.

## 1. Execution model

A scene's `code` field is a **function body**, not a function. The host compiles it as `new Function('ctx', 'api', code)` and calls it once per requested frame.

```js
ctx.fillStyle = '#263E48';
ctx.fillRect(0, 0, api.W, api.H);
```

- Two parameters: `ctx` (Canvas 2D) and `api`.
- Returning a function makes it the draw function for every later frame (see §5). Returning a Promise throws, because frames must be synchronous.
- The canvas is cleared and the `background` filled before your code runs, and `ctx` is wrapped in `save()` / `restore()`.
- Nothing persists between frames. Every frame is a full redraw from `api.t`.

Draw the whole frame every time. There is no incremental painting, no retained scene graph, no partial invalidation.

## 2. Coordinates and pixels

Always use `api.W` and `api.H`. Never read `ctx.canvas.width` / `height`.

The scene canvas is allocated at logical size × the host's `renderScale` for supersampling, and the context transform is already scaled. The host picks the factor and you never see it: preview draws at 1, export supersamples up to 2 until the surface hits 4K pixel area, and a host that specifies nothing gets 1. `api.W` / `api.H` report the logical size, and drawing in logical units lands correctly at any render scale. Reading the backing-store size gives you a larger number and silently misplaces everything.

Set `background: 'transparent'` to skip the background fill and preserve alpha, which matters when a transparent 3D layer needs earlier paint to show through.

## 3. Randomness

`api.rng()` returns a fresh generator on every frame, restarted from `api.seed`. The sequence therefore depends only on the seed — never on how many frames were rendered before.

This means a random value is a **fixed property of an entity**, not a value that advances over time. Consume in a stable order and derive motion from `api.t`:

```js
const r = api.rng();
for (let i = 0; i < 200; i += 1) {
  const x = r() * api.W;          // fixed position of particle i
  const y = r() * api.H;
  const phase = r() * Math.PI * 2;
  const drift = Math.sin(api.t * 2 + phase) * 12;
  ctx.fillRect(x, y + drift, 3, 3);  // motion comes from t
}
```

Change the loop order or insert a `r()` call and every downstream entity gets a different value. Keep the consumption sequence stable across edits.

Do not use `Math.random()`. Each frame would seed from a different state, so particles flicker and two exports of the same composition produce different video files.

## 4. Cues

`api.cues` holds dialogue cues **relative to this scene**, never to the composition. Each cue has `text`, `start`, `end`, and `chars`, where every char carries its own `start` / `end` for karaoke-style effects. Sources without word timing provide an empty `chars` array — do not fabricate timing.

Subtitle layout, styling, line breaking, and animation are authoring code. The engine has no theme system and no caption renderer.

## 5. Three

Three is not a separate scene type. A 3D region is an element of the same Canvas scene, created once.

```js
// top level: runs once, after resource preload
const hero = api.three({ rect: { x: api.W * 0.55, y: 80, width: api.W * 0.4, height: api.H - 160 } });
const mesh = new api.THREE.Mesh(geometry, material);
hero.scene.add(mesh);

return (ctx, api) => {           // draw: runs every frame
  mesh.rotation.y = api.t * 0.6;
  hero.draw(ctx);
};
```

- `api.three({ rect })` returns a layer with its own scene and camera. The camera aspect comes from the rect, so a 3D panel composes like any other element — no manual camera offset.
- `draw(ctx)` renders the layer and composites it right there, in paint order. Whatever you draw before it stays underneath; whatever you draw after it lands on top.
- One composition still owns one `WebGLRenderer`. Layers use viewport and scissor inside it, so ten 3D panels cost one WebGL context, not ten.
- `api.renderer` is that renderer. Tone mapping, shadow maps and pixel ratio are set there and stay set: one composition, one renderer, shared by every layer and every scene.
- `rect` defaults to the full scene. A full-scene layer with `background: 'transparent'` is how a 3D background sits under 2D content.
- Declare `needs: ['three']` on the scene. Without it `api.THREE` is `undefined` and `api.three()` throws.

### 5.1 Several 3D panels

Each call creates an independent layer with its own camera. This is the anatomy layout: three parts, three angles, three callouts.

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
  parts.forEach((layer, i) => label(ctx, layer.rect, `Part ${i + 1}`));
};
```

### 5.2 Images and text on a 3D surface

Resources are shared with Canvas, so a preloaded image is already a texture source:

```js
const logo = new api.THREE.Texture(api.img('logo'));
const panel = api.canvas(1024, 256);            // logical size; pixels are scaled up
const texture = new api.THREE.CanvasTexture(panel.canvas);

return (ctx, api) => {
  const p = panel.ctx;                          // already in scene coordinates
  p.clearRect(0, 0, panel.width, panel.height);
  p.font = '600 96px Inter, sans-serif';
  p.fillText('Rotor 42', 24, 120);              // fonts work here
  texture.needsUpdate = true;
  hero.draw(ctx);
};
```

`api.canvas()` is the only way text reaches a 3D surface, because Canvas 2D owns font rendering. Build the canvas in setup and repaint it each frame — do not allocate a new one per frame.

It takes logical units only; the supersampling factor stays inside the engine. `panel.ctx` arrives with the transform already applied, `panel.width` / `panel.height` are the numbers you passed, and `panel.blit(ctx, x, y)` composites it back at that logical size so source and destination pixels line up one to one. `panel.canvas` is the native surface, needed only where a pixel size matters, such as `CanvasTexture`. Clear with `clearRect(0, 0, panel.width, panel.height)` and never reset the transform on `panel.ctx`.

### 5.3 Cost

- Each layer costs one render plus one region-sized `drawImage`. Three 3D panels are roughly three renders; the 40 ms frame budget still applies.
- `draw()` is invalid inside setup, because a layer persists across frames and would leak otherwise.
- Seeded randomness is unchanged: `api.rng()` still restarts every frame, and 3D state must be a pure function of `api.t`.

## 6. Footage inside a scene

Footage is a scene resource, not a timeline object. Declare it and read the current frame:

```json
"resources": [{ "type": "video", "name": "foot", "src": "…/clip.mp4", "start": 2.0 }]
```

```js
return (ctx, api) => {
  const f = api.video('foot');        // read inside draw, every frame
  if (f) {
    ctx.save();
    ctx.beginPath();
    ctx.arc(320, 240, 180, 0, Math.PI * 2);
    ctx.clip();                        // place, crop, mask — all yours
    ctx.drawImage(f, 140, 60, 360, 360);
    ctx.restore();
  }
  ctx.fillStyle = '#fff';
  ctx.fillText('Minute 3', 96, 140);
};
```

- Read the frame **inside the draw function**. A frame read once in setup stays frozen at `t = 0`, because it is a decoded picture, not a live element.
- `null` means the host has not published that instant yet. Skip the paint; do not throw.
- `start` is the source-time offset. Add the scene's own offset when one file must continue across shots.
- A frame is a `CanvasImageSource`, so it can also become a texture: set `tex.image = f; tex.needsUpdate = true` each frame. `VideoTexture` is for `<video>` elements and does not apply here.
- A resource video has no audio. Put sound in the composition's `audio` list.

When the same file must continue across scenes — a talking-head master, a long background — declare it in each of those scenes with a `start` offset that continues where the previous scene stopped. The decoded file is cached by source, so the decoder and the network transfer happen once.

## 7. Checklist

These break reproducible export. Each one makes a second export of the same composition differ from the first:

- `Math.random()` — every frame reseeds from a fresh state.
- `Date.now()` / `performance.now()` — frame timing depends on machine load, so encode speed leaks into animation speed.
- Frame counters (`frame += 1`) instead of `api.t`.
- Any variable outside the draw body that accumulates across frames.
- `fetch` / `img.src` / `await` during frame evaluation. Declare resources in `resources` instead.
- `setInterval` / `requestAnimationFrame` — the host drives time, not the scene.

## 8. What the engine does not provide

Geometry, easing, layout, scheduling, text measurement, and style helpers belong to the compile-time kit. They may be prepended to `code` before it reaches the engine, but they are not engine APIs. If something is missing, it belongs in the compiler, not in `api`.
