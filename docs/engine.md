# Ticktoon 3.0 Engine Usage

**English** | [简体中文](engine.zh-CN.md)

**Audience:** developers integrating Ticktoon into their own browser app, or needing the Player / export / compiler API. If you only author a film through the CLI, read [`AGENTS.md`](AGENTS.md) — the authoring contract ships with the engine, and every project's `README.md` points at it. This guide focuses on embedding and host integration; you do not need it for normal film authoring.

This is the Ticktoon 3.0 usage guide. Protocol fields are authoritative in [`dist/protocol.d.ts`](../dist/protocol.d.ts); implementation and cache details are in [Internals](internals.md); version changes are in the [3.0 release notes](release-3.0.md).

## 1. Install and environment

Install Ticktoon 3.0:

```bash
npm install ticktoon
# or scaffold a new project folder:
npx ticktoon init my-film
```

- Rendering and export run in the browser and require Canvas and WebCodecs. Chrome 120+ is the verified baseline.
- The CLI and repository build require Node.js 18.18+; a current LTS is recommended.
- Three.js is not bundled into the main entry; the host injects it when using 3D layers.
- `ticktoon/compiler` is a Node-only compiler and diagnostics entry. It never enters the browser runtime.

## 2. Two ways to use Ticktoon

### Project mode: the primary entry

A project is a folder:

```text
my-film/
  film.ts
  ticktoon.json
  timeline.json
  narration.txt
  assets/
  scripts/voice.mjs
  scripts/edge-tts.mjs
  tsconfig.json
  README.md
```

```bash
npx ticktoon init my-film
npx ticktoon workbench ./my-film
npx ticktoon shot 1.2 4.6 --project ./my-film
npx ticktoon render --project ./my-film --out ./my-film/out/film.mp4

cd my-film
npm run voice -- --write
```

- No bundler, dev server, hand-written page, or page contract.
- `init [dir]` defaults to the current directory; a non-empty directory that is not a Ticktoon project is rejected. Add `--open` to start a detached workbench and open the editor after initialization. Templates live under `templates/`: `shared/` holds the project README, config and scripts, while `starter/` (default) and `intro/` provide film overlays. Complete showcase films live in the separate `ticktoon/ticktoon.github.io` repository.
- The workbench opens in a normal browser tab and provides playback, pause, frame step, seek, and an overview / audio / captions / annotations sidebar. There is no file watcher: run `npx ticktoon reload` after edits, or let `shot` / `render` recompile automatically.
- The page can save the current frame (JPEG q0.92), set the current frame as the cover, and export MP4 directly; CLI `shot` / `render` remain the agent and automation interface. Setting a cover writes `poster.jpg` in the project root (it asks before replacing an existing one) and `bundle` picks it up automatically.
- Shots default to `<project>/.ticktoon/shots` (JPEG q0.92, `--png` for lossless); CLI exports default to `<project>/.ticktoon/exports`. Use `sheet --evenly 5` to split the duration into 5 equal slices and sample the midpoint of each (fade-in and fade-out frames never take a cell), or pass explicit times.
- `npx ticktoon init` on an existing project refreshes generated files such as `ticktoon.resources.d.ts` without overwriting authored film/config files. `README.md` is generated too, but it is calibrated by every compile rather than only by `init`, so it always matches the engine that is installed; upgrading is `npm i -D ticktoon@<version>` and then any command. A project scaffolded by an earlier version still has the old in-project `AGENTS.md`; the first compile moves it to `.ticktoon/AGENTS.legacy.md` instead of deleting it.
- Only one project workbench is active at a time; opening another project stops the previous editor service. `shot` / `sheet` / `render` use isolated temporary receiver sessions and dedicated targets; they neither depend on nor close a running workbench. Run `workbench [dir]` in the foreground or with `--detach` when interactive review is needed. Use `workbench .` to open the current project, or to open a picker for all child projects when the current directory is a project collection, without changing persisted user config. `close` stops the active workbench and browser and clears stale state. `feedback` is file-only. Commands resolve an explicit `--project`, then the current directory, then the active workbench. Inside an installed project, `npx ticktoon` uses the project-local 3.x dependency.
- `narration.txt` holds one caption per line. `npm run voice -- --write` uses the built-in Node Edge TTS client (only the `ws` transport dependency) to synthesize `assets/audio/narration/` and replace narration audio plus cues in `timeline.json`. Edge returns real word boundaries; characters inside each word are distributed evenly. The `intro` template ships a narration track; the minimal `starter` template leaves audio empty, so voice generation is optional.

See sections 5 and 6 for project resources, audio, and cues.

### Browser bundles

`bundle` is a build-time command for static hosting and browser delivery. It compiles one project, or every direct child project under a directory, without starting Chrome:

```bash
npx ticktoon bundle . --out site
```

The output contains a `projects.json` index plus `projects/<name>/film.json`, `sources.json`, copied assets, poster images, and a browser-ready `runtime/` directory. `sources.json` lists every file in the project (minus `node_modules` and build output): text files carry their contents, while binary ones — video, audio, images, fonts, and anything over 256 kB — are listed with a `size` and `binary: true` so a source browser can grey them out instead of trying to render them as text. `projects.json` carries the `title` / `author` / `description` from each project's `ticktoon.json`; an empty `title` falls back to the folder name read as a phrase (`cinematic-demo` → `Cinematic Demo`), and empty `author` / `description` are omitted. `film.json` is the runtime payload used by the workbench; its resource URLs are relative to the hosting HTML document. The generated directory can be deployed to any static host. Node is only needed during the build, not by the resulting browser player.

### Frame annotations

The workbench can pause on a frame, let the user draw freehand notes, and save a description:

```text
.ticktoon/annotations.json
.ticktoon/annotations/<id>.png
```

- Each annotation stores time, frame, text, normalized stroke coordinates, and a composite snapshot;
- status is `open`, `resolved`, or `dismissed`;
- the agent reads open items with `npx ticktoon feedback --json` and the snapshot path;
- after fixing, run `npx ticktoon feedback resolve <id>` instead of deleting `annotations.json`.

Annotations are a feedback layer, not an editor: they do not move elements or change code automatically.

### Direct browser integration

If you already have a browser application, use `Player` and `exportFilm` directly:

```ts
import { Player } from 'ticktoon';

const player = new Player(film, { three });
await player.ready;
document.body.append(player.canvas);
await player.renderAt(0);
```

This path does not depend on the CLI, a project folder, or the workbench; `film` is a `Film` object you construct and validate yourself.

## 3. Film model

A `Film` contains:

- `width`, `height`, `fps`, `duration`
- `code`: the compiled JavaScript factory body
- optional `background`, `seed`, `cues`, `resources`, `audio`

There is no scene list, scene start, or scene-relative time. The film has one absolute frame coordinate:

```text
t = frame / fps
```

`code` is evaluated once after `ready` and must declare:

```js
function tick(frame) {
  const t = api.t; // absolute film seconds
  // paint the current frame
}
```

Top-level `const` values, pure functions, and device handles are created once. `api.frame`, `api.t`, randomness, image/data/video reads, `api.model`, and `audio.sfx` are available only while a frame is running. Do not retain the previous frame time, local progress, or accumulated simulation state.

Authoring projects are TypeScript-only:

- entries and local modules use `.ts`;
- `*.d.ts` is for declarations and is not bundled;
- `.js/.mjs/.mts/.cjs` sources or imports are rejected with a rename fix.

Projects use `film.ts` plus `scenes/scene1.ts`, `scene2.ts`, and so on. The compiler bundles them into one film with the same `ctx` / `api` / `audio`; scenes are plain draw functions, not runtime scene objects, local clocks, or lifecycle owners. Use an ordinary shared module only when multiple scenes actually reuse it. See [`AGENTS.md`](AGENTS.md) for the full authoring contract.

### Randomness

`api.random()` is a **replayable `Math.random`**: no arguments, returns the next number in `[0, 1)` on each call. The cursor is reset at the start of every frame and values derive from `hash(seed, cursor)` — no clock, no global sequence. So the nth call in a frame is always the same number: star positions, hues, and fixed phases stay put across the film, and a frame paints identically on retry, prefetch, seek, and export.

```js
const x = api.random() * api.W;                       // a fixed horizontal position per star
const y = api.random() * api.H;
const phase = api.random() * Math.PI * 2;             // a fixed phase
const alpha = 0.5 + 0.5 * Math.sin(api.t * 3 + phase); // motion uses api.t, not randomness
```

- A value is identified by **call order**: inserting an extra `api.random()` shifts every later value, just as with `Math.random`.
- Randomness gives fixed irregular values; continuous motion uses `api.t` with sin/cos or interpolation.
- `Math.random()` stays banned; the compiler fix points to `api.random()`.
- The old `api.rng(id)` and the two-argument random were removed in 3.0; old forms report a migration diagnostic.

## 4. Player

```ts
import { Player } from 'ticktoon';

const player = new Player(film, { three });
await player.ready; // validate, prepare fonts, evaluate the factory once

document.body.append(player.canvas);

const drawMs = await player.render(216); // waits for resources, retries the same frame
await player.renderAt(7.2);

player.tick(216); // low-level synchronous entry when resources are resident

player.dispose();
```

- `tick(frame)` is synchronous and returns void; a resource miss throws the internal `AssetPending`.
- `render()` awaits the load and retries the same frame, serialized in invocation order.
- The returned value is successful synchronous draw time, excluding resource waits.
- `frameAt(seconds)` / `secondsAt(frame)` convert time; frames must be integers in `[0, totalFrames - 1]`.
- `resourceStats()` and `assetStats()` report raw resource caches and coarse asset-group stats.

## 5. Resources

### Declaration

Project mode declares resources in `ticktoon.json`:

```json
{
  "resources": [
    { "type": "image", "name": "logo", "src": "assets/logo.png" },
    { "type": "data", "name": "map", "src": "assets/map.json" },
    { "type": "video", "name": "clip", "src": "assets/clip.mp4" },
    { "type": "font", "name": "Display", "src": "assets/Display.woff2" }
  ]
}
```

- Project-local `src` values must be under `assets/`; the host rewrites them to same-origin `/assets/...` URLs.
- Absolute remote URLs remain supported, but the remote origin must allow CORS.
- In direct browser integration, your host provides whatever URLs it serves.

### Reading

```js
const image = api.image('logo');
const bytes = api.data('map');
const videoFrame = api.video('clip', 3.5); // source-video time
```

- `type` is an extensible string; the core kinds are `image`, `font`, `video`, and `data`.
- Images and data load on first use; fonts load before `ready` and stay resident.
- A miss never returns null or draws a fallback; `render()` waits and retries.
- `data` is always raw `Uint8Array`; the engine does not infer JSON/CSV/GLB.
- Video shares decoders and frame caches by `(src, sourceTime)`.
- Images/data use a bounded LRU (2 GiB default); video frames default to 512 MiB.

### Fonts

The resource `name` is the CSS `FontFace` family:

```ts
ctx.font = '700 64px "Display", "Microsoft YaHei", sans-serif';
```

### Models

```js
api.model('assets/city.glb', {
  rect: { x: 0, y: 0, width: api.W, height: api.H },
});
```

`api.model` owns loading, GLB parsing, the default layer, animation, transform, drawing, and whole-group disposal. Unlike image/data/video/font resources, a model does **not** need a `resources` entry or a logical name: pass the literal project path `assets/...`. The compiler checks it and reports `FILM_MODEL_MISSING` when absent. Prefer a self-contained `.glb`. `ModelOptions` covers `rect`, `fov`, `camera`, `position`, `rotation`, `scale`, `animation`, `start`, `offset`, `speed`, and `loop`; `animation` accepts a clip name or index. The internal `AssetStream` is not exposed on the author `api`.

## 6. Audio and timeline

Project mode declares file audio and cues in `timeline.json`:

```json
{
  "audio": [
    { "src": "assets/bgm.mp3", "at": 0, "role": "bgm", "volume": 0.4 },
    { "src": "assets/voice/001.mp3", "at": 1.2, "duration": 3.1, "role": "narration" }
  ],
  "cues": [
    { "text": "First line", "start": 1.2, "end": 3.4 }
  ]
}
```

`ticktoon.json` references it with `"timeline": "timeline.json"`.

- `duration` may be omitted and defaults to the end of the film.
- `cues.chars` is optional; provide it only when per-character timing is needed.
- File audio becomes `Film.audio`; cues become `Film.cues` and `api.cues`.
- File audio is seek-safe and plays in the workbench.

Procedural sound is still generated inside `tick()`:

```ts
audio.sfx('pcm', {
  data: hit,      // mono Float32Array
  rate: 48000,
  gain: 0.3,
  pan: 0,
  dur: 0.5,
  loop: false,
});
```

PCM is only guaranteed to play in order; arbitrary seek may miss earlier triggers. The engine resamples to 48 kHz, fades the tail, schedules preview audio, and mixes export audio. SFX from failed frame attempts are not committed twice.

Export audio is AAC-LC, 48 kHz, stereo, 128 kbps; fps must divide 48000.

## 7. MP4 export

```ts
import { exportFilm } from 'ticktoon/io';

const stream = await exportFilm(film, {
  quantizer: 20,
  resourceCacheBytes: 2 * 1024 ** 3,
  videoCacheBytes: 512 * 1024 ** 2,
  onProgress: (progress) => console.log(progress),
  onFrame: ({ frame, time, drawMs }) => console.log({ frame, time, drawMs }),
});

await stream.pipeTo(writable);
```

`writable` is a browser-provided `WritableStream`, for example a `FileSystemWritableFileStream` from the File System Access API or a download/OPFS writer. Rendering starts when the stream is first read; cancel, error, and completion clean up players, decoders, temporary files, and encoders.

Options include `bitrate`, `quantizer`, `videoCodec`, `three`, `onVideoEncoder`, `onAudioEncoder`, `onStorageBackend`, and `onStorageFallback`. MP4 uses `fastStart: 'reserve'`; temporary files prefer OPFS and fall back to paged memory.

The CLI `render` command accepts `--quantizer N` (0–51, lower = higher quality; default 20) or `--bitrate 10M` (target bitrate, plain bps or a `k` / `M` suffix) to override the default encode; the two flags are mutually exclusive.

Project-mode `render` uses an isolated temporary page and its own Player with a film snapshot from the start of the export; it does not reuse or close the Studio page.

## 8. Multi-file compilation and QA

New projects provide one everyday check command:

```bash
npm run check
```

It runs `tsc --noEmit` followed by `ticktoon compile`, which collects every local `.ts` module and runs the same composition pipeline as `shot` / `render` without launching Chrome. This is faster than a frame render and catches compiler diagnostics that TypeScript alone does not check.

For CI or custom tooling, the underlying CLI is also available:

```bash
npx ticktoon compile
npx ticktoon compile --out .ticktoon/film.js  # advanced: also writes film.js.map
```

For custom hosts, `compileFilm()` is the Node-only lower-level entry:

```ts
import { compileFilm, locateFilmError } from 'ticktoon/compiler';

const result = await compileFilm(files, {
  entry: 'film.ts',
  resources: [
    { type: 'image', name: 'logo', src: 'assets/logo.png' },
  ],
  assets: ['assets/logo.png', 'assets/city.glb'],
  hostGlobals: ['TT', 'FONTS'],
});
```

- Only `.ts` entries and local modules are accepted; `*.d.ts` is ignored.
- It checks syntax, unresolved identifiers, external npm imports, forbidden nondeterministic APIs, top-level mutable state, module-scope frame access, and literal resource references.
- It checks literal `api.model` paths and reports `FILM_MODEL_MISSING` when absent.
- Every error carries a `fix`.
- `locateFilmError(sourceMap, error)` maps a `new Function` stack frame back to the authored file and line.

## 9. Three.js

With a host-injected `three` module, film code can use `api.THREE`, `api.renderer`, `api.three(key, options)`, and `api.model(...)`. The WebGLRenderer is created lazily on first access.

```js
const stage = api.three('stage', {
  rect: { x: 0, y: 0, width: api.W, height: api.H },
  fov: 46,
});
stage.camera.position.set(0, 2, 8);
stage.camera.lookAt(0, 0, 0);
stage.draw(ctx);
```

- All 3D layers share one WebGLRenderer and composite through viewport/scissor rectangles.
- `api.model` owns standard GLB loading, single-clip animation, transform, and whole-group disposal.
- Animation is evaluated from absolute film time, not accumulated `deltaTime`.
- Layers, cameras, geometry, and materials must not retain a previous-frame pose.
- The first version supports one clip only, without blending, IK, or an animation state machine.

### 9.1 Custom lighting: studio, environment map, per-frame lamp control

When `api.model` creates a layer it adds a `HemisphereLight(0xffffff, 0x202838, 1.8)` and a `DirectionalLight(0xffffff, 2.4)` at `(4, 8, 6)`, and frames the camera from the bounding box. For product-film lighting you can take the same layer back in `tick` and change it:

- The layer key is `'__model:' + src`: `api.model('assets/glb/car.glb')` corresponds to `api.three('__model:assets/glb/car.glb')`.
- Traverse `layer.scene`, remove every node with `o.isLight`, then add your own lights.
- `api.renderer` is shared by all 3D layers: its default is `NoToneMapping`; set `toneMapping = api.THREE.ACESFilmicToneMapping` and `toneMappingExposure` inside `tick`.
- `scene.environment` + `scene.environmentIntensity` take effect directly. `api.THREE` exposes `PMREMGenerator`: build a small scene (emissive `MeshBasicMaterial` panels inside a room shell) and bake it with `fromScene(scene, sigma, near, far, { size })`, then `dispose()`. This relies on three restoring renderer state when `fromScene` returns — current implementation behaviour, not an engine contract; re-check when upgrading three.
- Materials can be identified by `material.name` and their `emissiveIntensity` changed per frame (e.g. headlamps following an ignition curve). Remember the authored strength on first traversal (`m.__base = m.emissiveIntensity`) because glTF's `KHR_materials_emissive_strength` is folded into that property.
- On the frame a layer is first created, `api.model` has already drawn it once with the default lights. After setting up your lights, call `layer.draw(ctx)` once more in the same frame to recomposite. 2D/3D stacking follows call order.

```ts
// camPos(t) / camLook(t) are the film's own camera functions, omitted here
const T: any = api.THREE;
const CAR = 'assets/glb/car.glb';
const LAYER = '__model:' + CAR;
// A module-level const object may hold cross-frame handles (layer, material list); no module-level let.
const STAGE: { layer: any; lit: boolean; head: any[] } = { layer: null, lit: false, head: [] };

function setupStage(): any {
  const layer: any = api.three(LAYER); // the same layer api.model created
  if (STAGE.lit && STAGE.layer === layer) return layer;
  STAGE.layer = layer;
  STAGE.lit = true;
  STAGE.head = [];

  const scene = layer.scene;
  // 1) drop the default hemisphere + directional pair
  const old: any[] = [];
  scene.traverse((o: any) => { if (o.isLight) old.push(o); });
  for (const o of old) scene.remove(o);
  // 2) your own lights
  const key = new T.SpotLight(0xeaf1ff, 150, 46, 0.62, 0.9, 2);
  key.position.set(-4.6, 6.8, 4.6);
  key.target.position.set(0, 0.45, 0.7);
  scene.add(key);
  scene.add(key.target);
  scene.add(new T.HemisphereLight(0x8aa2cc, 0x0a0c12, 0.3));
  // 3) tone mapping on the shared renderer
  const renderer: any = api.renderer;
  renderer.toneMapping = T.ACESFilmicToneMapping;
  renderer.toneMappingExposure = 0.95;
  // 4) collect emissive materials by name, remembering their authored strength (dedupe shared materials)
  const seen = new Set<any>();
  scene.traverse((o: any) => {
    if (!o || !o.isMesh) return;
    const mats = Array.isArray(o.material) ? o.material : [o.material];
    for (const m of mats) {
      if (!m || seen.has(m)) continue;
      seen.add(m);
      if (m.name === 'Headlight') {
        m.__base = m.emissiveIntensity;
        STAGE.head.push(m);
      }
    }
  });
  return layer;
}

export function tick(frame: number): void {
  const t = frame / api.fps;
  const strike = 0.5 + 0.5 * Math.sin(t * 3); // replace with your lamp curve
  // Once the stage exists, drive the lamps before api.model draws this frame
  if (STAGE.lit) for (const m of STAGE.head) m.emissiveIntensity = m.__base * strike;
  api.model(CAR, {
    rect: { x: 0, y: 0, width: api.W, height: api.H },
    fov: 30,
    camera: { position: camPos(t), lookAt: camLook(t) },
  });
  if (!STAGE.lit) {
    // First frame: api.model drew once with default lights; build the stage and redraw in the same frame
    const layer = setupStage();
    for (const m of STAGE.head) m.emissiveIntensity = m.__base * strike;
    layer.draw(ctx);
  }
}
```

`api.model`'s `camera` overwrites `layer.camera` position and lookAt every frame, so the camera is fully controlled by film code; `rect` and `fov` only apply when the layer is first created. The host injects three r180; its `GLTFLoader` supports `KHR_materials_emissive_strength` / `transmission` / `clearcoat` / `iridescence` / `sheen` / `specular` / `anisotropy` / `volume` / `dispersion` / `ior` / `unlit`, and does not support `KHR_materials_variants`.

## 10. Known limitations

- One active workbench project is supported; concurrent multi-project editing is intentionally not isolated.
- Code-synthesized PCM does not guarantee arbitrary seek; file audio is seek-safe.
- Page export prefers the File System Access API and streams to disk; when unavailable it falls back to an in-memory Blob. Long exports still need chunked writing.
- SRT/VTT parsing belongs to upstream tools, not the engine.
- Advanced 3D interop (managed render targets, depth interleaving, layered debugging) is not implemented.

## 11. Further reading

- [3.0 release notes](release-3.0.md)
- [Internals](internals.md)
- [Protocol types `protocol.d.ts`](../dist/protocol.d.ts)
- [Cinematic showcase film](https://github.com/ticktoon/ticktoon.github.io/blob/main/films/cinematic-demo/film.ts)
