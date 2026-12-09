# examples

**English** · [简体中文](README.zh-CN.md)

Ticktoon's online demo: one page, two functions—preview with `tick(t)` and export MP4 with `exportComposition`.

## Run

```bash
cd examples
npm install
npm run dev
# http://localhost:5180
```

## What's inside

- `src/scenes.ts` — a 6-second, 1280×720, 30fps composition with three contiguous `code` clips: a dark intro with the logo, a bar chart, and an outro. Change content here.
- `src/main.ts` — playback, frame stepping, and timeline scrubbing. The export button passes the same composition to `exportComposition`, encodes MP4 in the browser, and provides a download link.
- `src/assets/` — the logo and fonts used by the example.
- `index.html` — page shell and styles.

## Images and fonts

Both are declared through clip `resources`; do not hardcode paths in `ctx` or rely on a list of system font names.

```ts
resources: [
  { type: 'image', name: 'logo', src: logoUrl },
  { type: 'font',  name: 'Alimama ShuHeiTi', src: displayUrl },
]
```

- **Images:** in frame code, `const logo = api.img('logo')` returns a `CanvasImageSource` that can be passed directly to `drawImage`. Loading finishes in the clip's `ready` phase; frame functions only draw synchronously.
- **Fonts:** `name` is the family registered with `FontFace`. Once loaded, use `ctx.font = '86px "Alimama ShuHeiTi"'`. **Do not set `weight`**—each of these files contains only one weight. Forcing `bold` makes the browser synthesize a second weight and degrades the glyph shapes.
- Missing Chinese glyphs fall back to system fonts. If the Chinese typeface must stay consistent, supply a font file that includes the required characters.

Example assets live in `examples/src/assets/`.
