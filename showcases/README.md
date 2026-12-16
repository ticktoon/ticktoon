# Showcases

Runnable, complete films that demonstrate what Ticktoon can do. These are reference projects, not the scaffold copied by `init` and not part of the npm package.

Each case keeps its own `film.ts`, `ticktoon.json`, timeline and assets. From the repository root, run one with the local CLI:

```bash
node bin/ticktoon.mjs workbench showcases/<case-name>
```

Use `compile` and `shot` for quick checks:

```bash
node bin/ticktoon.mjs compile --project showcases/<case-name>
node bin/ticktoon.mjs shot 2 6 --project showcases/<case-name>
```

The public homepage embeds the rendered showcase videos from `homepage/assets/`.
