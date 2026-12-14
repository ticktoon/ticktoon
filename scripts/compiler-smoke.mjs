import assert from 'node:assert/strict';
import { compileFilm, locateFilmError } from '../dist/compiler/index.js';

// TypeScript is the default authoring language: annotations are erased before the
// bundle runs, and every diagnostic must still point at the authored .ts line.
const files = [
  {
    path: 'layers/a.ts',
    source: `export const PALETTE: Record<string, string> = { ink: '#111' };\nexport function drawA(ctx: CanvasRenderingContext2D, frame: number): void { ctx.fillRect(frame, 0, 1, 1); }\n`,
  },
  {
    path: 'layers/b.ts',
    source: `export function drawB(ctx: CanvasRenderingContext2D, frame: number): void { ctx.fillRect(frame + 1, 0, 1, 1); }\n`,
  },
  {
    path: 'film.ts',
    // Both import styles the docs allow: bare, and with the .ts extension.
    source: `import { drawA } from './layers/a';\nimport { drawB } from './layers/b.ts';\ninterface Props { frame: number }\nexport function tick(frame: Props['frame']): void { drawA(ctx, frame); drawB(ctx, frame); }\n`,
  },
];

const compiled = await compileFilm(files);
assert.equal(compiled.ok, true, compiled.diagnostics.map((d) => `${d.code}: ${d.message}`).join('\n'));
assert.ok(compiled.code.includes('var tick = __ticktoonFilm.tick;'));
assert.ok(!compiled.code.includes('interface Props'), 'type declarations must not reach the bundle');
assert.ok(compiled.sourceMap);
assert.ok(JSON.parse(compiled.sourceMap).sources.includes('film.ts'));

const rects = [];
const ctx = { fillRect: (...args) => rects.push(args) };
const factory = new Function('ctx', 'api', 'audio', `${compiled.code}\nreturn tick;`);
const tick = factory(ctx, {}, {});
tick(7);
assert.deepEqual(rects, [[7, 0, 1, 1], [8, 0, 1, 1]]);

const rejected = await compileFilm([{
  path: 'film.ts',
  // The interface pushes the body down five lines, so a diagnostic that reports
  // the erased line instead of the authored one shows up here.
  source: `interface Palette {
  ink: string;
  paper: string;
  accent: string;
  glow: string;
}
const local: number = api.t;
let cursor = 0;
export function tick(frame: number): void {
  Math.random();
  missingName();
  api.rng('old');
  api.random('star', 0);
  api.image('notDeclared');
}
`,
}], {
  resources: [{ type: 'image', name: 'declared', src: 'a.png' }],
});
assert.equal(rejected.ok, false);
const codes = new Set(rejected.diagnostics.map((diagnostic) => diagnostic.code));
assert.ok(codes.has('FILM_FRAME_API_IN_MODULE_SCOPE'));
assert.ok(codes.has('FILM_MUTABLE_MODULE_STATE'));
assert.ok(codes.has('FILM_FORBIDDEN_API'));
assert.ok(codes.has('FILM_UNDEFINED_IDENTIFIER'));
assert.ok(codes.has('FILM_RESOURCE_MISSING'));
assert.ok(codes.has('FILM_REMOVED_API'));
assert.ok(codes.has('FILM_RANDOM_ARGS'));

// A rule an author cannot act on is half a diagnostic, so every error carries one.
for (const diagnostic of rejected.diagnostics) {
  assert.ok(diagnostic.fix && diagnostic.fix.length > 0, `${diagnostic.code} has no fix`);
}

const scope = rejected.diagnostics.find((d) => d.code === 'FILM_FRAME_API_IN_MODULE_SCOPE');
assert.equal(scope?.line, 7, `module-scope api.t must map to the authored line, got ${scope?.line}`);
const forbidden = rejected.diagnostics.find((d) => d.code === 'FILM_FORBIDDEN_API');
assert.equal(forbidden?.line, 10, `Math.random must map to the authored line, got ${forbidden?.line}`);
assert.match(forbidden?.fix ?? '', /api\.random/, 'Math.random fix must point at api.random');
const removed = rejected.diagnostics.find((d) => d.code === 'FILM_REMOVED_API');
assert.match(removed?.fix ?? '', /api\.random/, 'api.rng migration fix must point at api.random');
const randomArgs = rejected.diagnostics.find((d) => d.code === 'FILM_RANDOM_ARGS');
assert.match(randomArgs?.fix ?? '', /no arguments/, 'old two-arg random must say to drop arguments');
const resource = rejected.diagnostics.find((d) => d.code === 'FILM_RESOURCE_MISSING');
assert.match(resource?.fix ?? '', /ticktoon\.json/, 'resource diagnostics must say where to declare it');

const throwing = await compileFilm([{
  path: 'film.ts',
  source: `export function tick(frame: number): void {\n  throw new Error('boom');\n}\n`,
}]);
assert.equal(throwing.ok, true);
const throwingTick = new Function('ctx', 'api', 'audio', `${throwing.code}\nreturn tick;`)({}, {}, {});
let thrown;
try { throwingTick(0); } catch (error) { thrown = error; }
assert.ok(thrown);
const located = locateFilmError(throwing.sourceMap, thrown);
assert.equal(located?.file, 'film.ts');
assert.equal(located?.line, 2);

// Only TypeScript is an authoring source. JS entries and JS-style local imports
// must fail before bundling, with a fix the author can apply.
const jsEntry = await compileFilm([{
  path: 'film.js',
  source: `export function tick(frame) { ctx.fillRect(0, 0, 1, 1); }\n`,
}], { entry: 'film.js' });
assert.equal(jsEntry.ok, false);
assert.ok(jsEntry.diagnostics.some((d) => d.code === 'FILM_ENTRY_NOT_TS'));
for (const diagnostic of jsEntry.diagnostics) {
  assert.ok(diagnostic.fix && diagnostic.fix.length > 0, `${diagnostic.code} has no fix`);
}

const jsImport = await compileFilm([{
  path: 'film.ts',
  source: `import { draw } from './draw.js';\nexport function tick(frame: number): void { draw(); }\n`,
}]);
assert.equal(jsImport.ok, false);
const importDiagnostic = jsImport.diagnostics.find((d) => d.code === 'FILM_SOURCE_EXTENSION');
assert.ok(importDiagnostic, 'a .js import must be reported as a source-extension error');
assert.match(importDiagnostic.fix ?? '', /\.ts/, 'the import fix must name the .ts replacement');

// Declaration files describe types but never become runtime sources.
const withDeclaration = await compileFilm([
  {
    path: 'film.ts',
    source: `import type { Shape } from './types';\nexport function tick(frame: number): void { ctx.fillRect(frame, 0, 1, 1); }\n`,
  },
  { path: 'types.d.ts', source: `export interface Shape { x: number }\n` },
]);
assert.equal(withDeclaration.ok, true, withDeclaration.diagnostics.map((d) => `${d.code}: ${d.message}`).join('\n'));

console.log('compiler smoke ok: TS-only sources, both import styles, ESM scopes, bundle execution, QA diagnostics with fixes and source-mapped positions');
