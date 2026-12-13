# examples

**English** · [简体中文](README.zh-CN.md)

Ticktoon's online demo: one 12-second 1280×720 30 fps film with two Three.js views, playback, frame stepping, scrubbing, and browser-side MP4 export.

## Run

`ticktoon` is a `file:..` dependency symlinked to the engine repository. Build the engine first so its `dist` output exists:

```bash
# repository root
npm install
npm run build

cd examples
npm install
npm run dev
# http://localhost:5180
```

After changing engine source, rerun `npm run build` at the repository root. Vite reads the linked package's `dist` entry.

### Switch between local and npm engine

The dependency block can be edited manually as follows (JSONC comment shown for illustration; `package.json` itself does not allow comments):

```jsonc
"dependencies": {
  "ticktoon": "file:..",          // local engine
  // "ticktoon": "3.0.0-beta.1"  // published npm prerelease
}
```

Or switch and reinstall automatically:

```bash
npm run engine:local
npm run engine:npm
```

## What's inside

- `src/film.ts` — the complete film factory and `tick(frame)`. Top-level Three assets are initialized once; every frame is computed from the absolute `api.t`.
- `src/main.ts` — playback, frame stepping, timeline scrubbing via `player.renderAt()`, and MP4 export via `exportFilm()`.
- `index.html` — page shell and styles.

The film uses the current 3.0 factory contract: top-level Three assets are initialized once, `tick(frame)` computes every frame from absolute `api.t`, playback uses resource-aware `Player.render()`, and export uses `exportFilm()`.
