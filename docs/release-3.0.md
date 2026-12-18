# Ticktoon 3.0 release notes

**Status:** Ticktoon 3.0, protocol version `3.0`.

**Audience:** anyone evaluating 3.0 or upgrading from 2.x. This is a changelog, not an authoring or API reference — see the generated `AGENTS.md` for film authoring and [Engine Usage](engine.md) for API details.

Ticktoon 3.0 is a breaking rewrite. It removes scenes and the scene lifecycle, collapses the runtime to one absolute timeline, and moves authoring into a TypeScript project with a built-in workbench.

## Highlights

### Project mode: one folder, one film

```bash
npx ticktoon init my-film
npx ticktoon workbench ./my-film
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
- `shot`, `sheet`, and `render` use isolated temporary sessions; the Studio remains an independent review surface.

The workbench is one long-lived Studio that serves **all projects**: the top-bar picker switches projects in place, recompiling without closing the Studio or starting another process. It can be opened with **no project**: omit `[dir]` and the Studio starts empty, listing projects in the picker and asking the user to choose one (the runtime state's `dir` stays empty until then). Its runtime state is a single global file (`~/.ticktoon/workbench.json`) whose `dir` tracks the displayed project; annotations and assets follow that project. It runs in the foreground by default; `--detach` starts it in the background. `--no-open` pops no browser window: the CDP page lives in a private headless Chrome and the printed URL is meant to be displayed by a host panel (agent workflows). `--status` probes only: it prints JSON (`active` / `url` / `dir` / `headless`) and starts nothing, so an agent can detect a user-opened visible Studio and skip opening a side panel.

The picker scans the parent folder set by `npx ticktoon config --projects-root <dir>` (user setting in `~/.ticktoon/config.json`); when unset it falls back to the current Studio project's parent, or to the current directory for an empty Studio. Starting a workbench first probes for a live Studio: if one exists it is reused and switched to the requested project in place (or left as-is for a no-arg call), so a user's full-screen Studio and an agent side panel never become two instances. The workbench binds a stable port 3473 (increments when busy, falls back to ephemeral if all are taken), so its URL survives restarts; batch commands `shot` / `sheet` / `render` keep using ephemeral ports and never take the fixed port.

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

- One headed host browser is reused across commands for the workbench (visible Chrome, real GPU); the first launch pays the cold-start cost.
- `shot` / `sheet` / `render` each run in a throwaway headless Chrome (`--headless=new`, temp profile, closed and removed when the command exits): no window, no interference with the workbench, and nothing left behind to be reaped;
- `workbench --no-open` keeps its CDP page in a private throwaway headless Chrome too: no shared host browser window, and `close` cleans it up;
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
- One Studio is active at a time and serves multiple projects by switching in place; concurrent multi-project editing is intentionally not isolated.
- Page export prefers the File System Access API and streams to disk; when unavailable it falls back to an in-memory Blob. Long exports still need chunked writing.
- SRT/VTT subtitle parsing is not part of the engine; upstream tools should convert to `timeline.cues`.
- Advanced 3D interop (managed render targets, depth interleaving, layered debugging) is not implemented.
- Real-world GLB coverage beyond the bundled showcase is still limited.

## Documentation

- [Engine usage](engine.md) · [简体中文](engine.zh-CN.md)
- [Internals](internals.md) · [简体中文](internals.zh-CN.md)
- [Protocol types](../dist/protocol.d.ts)
