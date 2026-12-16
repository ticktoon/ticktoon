# Ticktoon 3.0 release notes

**Status:** `3.0.0-beta.5`, prerelease on the npm `next` tag. Protocol version `3.0`. `latest` remains the 2.x line until 3.0 is promoted.

**Audience:** anyone evaluating 3.0 or upgrading from 2.x. This is a changelog, not an authoring or API reference — see the generated `AGENTS.md` for film authoring and [Engine Usage](engine.md) for API details.

Ticktoon 3.0 is a breaking rewrite. It removes scenes and the scene lifecycle, collapses the runtime to one absolute timeline, and moves authoring into a TypeScript project with a built-in workbench.

## Highlights

### Project mode: one folder, one film

```bash
npx ticktoon@next init my-film
npx ticktoon@next workbench ./my-film
```

A project is a folder:

```text
my-film/
  film.ts
  ticktoon.json
  timeline.json
  assets/
  tsconfig.json
  AGENTS.md
```

There is no bundler, dev server, hand-written page, or page contract. The CLI serves the compiled film and project assets through its own loopback host.

`init [dir]` defaults to the current directory; a non-empty directory that is not a Ticktoon project is rejected. `workbench [dir]` accepts an optional project path, and the other project commands accept `--project <dir>`.

### Workbench

`npx ticktoon workbench` opens the project workbench in a **normal browser tab**:

- play, pause, frame step, seek, frame/time readout;
- audio and cue timeline markers, with click-to-seek;
- save the current frame and export MP4 from the page;
- freehand frame annotations with a note, written to `.ticktoon/annotations.json` for the agent;
- explicit `reload` after edits; no project file watcher;
- file audio and procedural PCM playback;
- compile failures keep the last good frame, playback position, and full diagnostics on screen;
- `shot`, `sheet`, and `render` reuse the same page instead of launching separate preview/export pages.

The workbench reuses a singleton host browser and allows one active project at a time. It runs in the foreground by default; `--detach` starts it in the background. Opening another project stops the previous editor service.

### TypeScript authoring

Author sources are TypeScript only:

- `film.ts` and local modules use `.ts`;
- `*.d.ts` is for declarations and is not bundled;
- `.js`, `.mjs`, `.mts`, and `.cjs` sources or imports are rejected with a migration fix;
- the runtime still receives one JavaScript `code` string, so TypeScript costs nothing at frame time.

New projects' `npm run check` runs `tsc --noEmit` and `ticktoon compile`; the latter runs the multi-file bundler and project diagnostics without launching Chrome. `ticktoon compile --out <file>` can optionally emit the combined JS and source map for debugging.

### Assets

Project assets live under `assets/` and are served at `/assets/*`. Images, fonts, videos, raw data, audio, and models share the same project-relative path convention.

```ts
api.image('logo');                 // declared image resource
api.data('map');                   // raw bytes
api.video('clip', 3.5);            // decoded frame at source time 3.5s
api.model('assets/city.glb');      // managed GLB component
```

`api.img` has been renamed to `api.image`. The internal asset-group handle is no longer exposed on the author `api`.

### Timeline: audio and cues

`ticktoon.json` references a project timeline:

```json
"timeline": "timeline.json"
```

```json
{
  "audio": [
    { "src": "assets/bgm.mp3", "at": 0, "role": "bgm", "volume": 0.4 },
    { "src": "assets/voice.mp3", "at": 1.2, "duration": 3.1, "role": "narration" }
  ],
  "cues": [
    { "text": "First line", "start": 1.2, "end": 3.4 }
  ]
}
```

- File audio is timeline-declared and seek-safe.
- `cues` are available as `api.cues`; `chars` is optional.
- `audio.sfx('pcm', …)` remains the frame-triggered path for synthetic sound.

### Rendering

- One `tick(frame)` draws the whole film; frame number is the only time input.
- Canvas 2D and Three.js layers can be mixed in one frame.
- `api.model()` provides one-line managed GLB loading, animation, transform, and group disposal.
- Images, data, video frames, and model groups use bounded caches / coarse groups instead of unbounded accumulation.

### Browser host

- One headed host browser is reused across commands; the first launch pays the cold-start cost.
- Headed mode uses the real GPU. `--headless` is for CI / no-display environments only.
- A headed/headless mode mismatch is reported instead of silently reusing the wrong mode.
- Project outputs default to `<project>/.ticktoon/shots` and `<project>/.ticktoon/exports`.

## Migration from 2.x

- **Scenes are gone.** There is no scene list, scene start, scene-relative time, `scene.setup`, or `api.cache`. The runtime is one absolute `tick(frame)`.
- **JavaScript film sources are no longer accepted.** Rename sources to `.ts` and update imports.
- **`api.img` → `api.image`.**
- **`api.assets` is not an author API.** Models use `api.model`.
- **Preview is replaced by the workbench.** `npx ticktoon workbench` is the review surface.
- **Project assets belong under `assets/`.** Local `src` values must be `assets/...`; absolute remote URLs remain supported.
- **The old ticktoon-skill preview/lab workflow is retired.** Any future authoring layer should be a thin package on top of the engine and workbench.
- **Requires Node 22+ and Chrome.**

## Known limitations

- Code-synthesized PCM triggered inside `tick()` is ordered correctly during playback, but arbitrary seek may miss earlier triggers. File audio from `timeline.json` is seek-safe.
- Only one active workbench project is supported; concurrent multi-project editing is intentionally not isolated.
- Page export prefers the File System Access API and streams to disk; when unavailable it falls back to an in-memory Blob. Long exports still need chunked writing.
- SRT/VTT subtitle parsing is not part of the engine; upstream tools should convert to `timeline.cues`.
- Advanced 3D interop (managed render targets, depth interleaving, layered debugging) is not implemented.
- Real-world GLB coverage beyond the bundled showcase is still limited.

## Documentation

- [Engine usage](engine.md) · [简体中文](engine.zh-CN.md)
- [Internals](internals.md) · [简体中文](internals.zh-CN.md)
- [Protocol types](../dist/protocol.d.ts)
