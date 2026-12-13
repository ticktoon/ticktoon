import assert from 'node:assert/strict';
import { compileFilm, locateFilmError } from '../dist/compiler/index.js';

const files = [
  {
    path: 'layers/a.mjs',
    source: `export const PALETTE = { ink: '#111' };\nexport function drawA(ctx, frame) { ctx.fillRect(frame, 0, 1, 1); }\n`,
  },
  {
    path: 'layers/b.mjs',
    source: `export const PALETTE = { ink: '#222' };\nexport function drawB(ctx, frame) { ctx.fillRect(frame + 1, 0, 1, 1); }\n`,
  },
  {
    path: 'tick.mjs',
    source: `import { drawA } from './layers/a.mjs';\nimport { drawB } from './layers/b.mjs';\nexport function tick(frame) { drawA(ctx, frame); drawB(ctx, frame); }\n`,
  },
];

const compiled = await compileFilm(files);
assert.equal(compiled.ok, true, compiled.diagnostics.map((d) => `${d.code}: ${d.message}`).join('\n'));
assert.ok(compiled.code.includes('var tick = __ticktoonFilm.tick;'));
assert.ok(compiled.sourceMap);
assert.ok(JSON.parse(compiled.sourceMap).sources.includes('tick.mjs'));

const rects = [];
const ctx = { fillRect: (...args) => rects.push(args) };
const factory = new Function('ctx', 'api', 'audio', `${compiled.code}\nreturn tick;`);
const tick = factory(ctx, {}, {});
tick(7);
assert.deepEqual(rects, [[7, 0, 1, 1], [8, 0, 1, 1]]);

const rejected = await compileFilm([{
  path: 'tick.mjs',
  source: `const local = api.t;\nlet cursor = 0;\nexport function tick(frame) {\n  Math.random();\n  missingName();\n  api.img('notDeclared');\n}\n`,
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
assert.equal(rejected.diagnostics.find((d) => d.code === 'FILM_FRAME_API_IN_MODULE_SCOPE')?.line, 1);

const throwing = await compileFilm([{
  path: 'tick.mjs',
  source: `export function tick(frame) {\n  throw new Error('boom');\n}\n`,
}]);
assert.equal(throwing.ok, true);
const throwingTick = new Function('ctx', 'api', 'audio', `${throwing.code}\nreturn tick;`)({}, {}, {});
let thrown;
try { throwingTick(0); } catch (error) { thrown = error; }
assert.ok(thrown);
const located = locateFilmError(throwing.sourceMap, thrown);
assert.equal(located?.file, 'tick.mjs');
assert.equal(located?.line, 2);

console.log('compiler smoke ok: ESM scopes, bundle execution, QA diagnostics and source-map error location');
