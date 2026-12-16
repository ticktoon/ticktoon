# Local development

This is the shortest path to run the current engine and workbench without publishing to npm.

## Quick start

```bash
npm install
npm run dev
```

`npm run dev` does four things:

1. builds the current `src/` and `workbench/` into `dist/`;
2. starts `tsc --watch` for Node-side changes;
3. starts the workbench bundle watcher;
4. creates `playground/demo/` if needed and opens its workbench in Chrome.

The terminal stays attached to the workbench. `Ctrl+C` stops the workbench and the watchers.

`playground/` is ignored by git, so you can edit or delete it freely.

## Edit and reload

| You changed | What happens | What to do |
|---|---|---|
| `film.ts` / `timeline.json` | No project file watcher | Run `npx ticktoon reload`, or `shot` / `render` to recompile |
| `workbench/code-page.ts` / `.html` | esbuild rebuilds `dist/code-page.js` | Reload the workbench tab (`Ctrl+R`) |
| `src/**` runtime code | `tsc --watch` writes new `dist` | Reload the tab; restart `workbench` if the host process changed |
| `src/host/browser.ts` or other host process code | `tsc --watch` writes new `dist` | Stop `workbench`, then run `npm run playground` again |

## If no browser window appears

```bash
node bin/ticktoon.mjs open
```

If it reports a `headless` host, the next `playground` will close it and open a visible workbench automatically. If it still does not appear, check the Windows taskbar for a Chrome window, or run:

```bash
node bin/ticktoon.mjs close
npm run playground
```

## Other commands

```bash
npm run dev:watch       # watchers only, no browser
npm run playground      # open playground/demo without rebuilding
npm run dev:workbench   # rebuild only the workbench bundle
```

Use `npm run dev:workbench` when you only touch `workbench/**` and already have a workbench open.

## Checks

```bash
npm run typecheck
npm run smoke
```

`npm run smoke` covers the runtime, compiler, project loader and timeline loader. Visual checks happen in the workbench.

## Test the packaged shape

```bash
npm pack
mkdir -p /tmp/ticktoon-pack && cd /tmp/ticktoon-pack
npm init -y
npm install /path/to/ticktoon-3.0.0-beta.5.tgz
./node_modules/.bin/ticktoon init film --no-install
cd film
npm install /path/to/ticktoon-3.0.0-beta.5.tgz
npx ticktoon workbench
```
