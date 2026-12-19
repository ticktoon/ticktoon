import assert from 'node:assert/strict';
import { createServer } from 'node:http';
import { WebSocketServer } from 'ws';
import { mkdtemp, mkdir, readFile, writeFile, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { buildFilmPayload } from '../dist/host/project.js';
import { bundleProjects } from '../dist/host/bundle.js';
import { CdpConnection } from '../dist/host/cdp.js';
import { syncProjectContract } from '../dist/host/contract.js';
import {
  clearResolvedAnnotations,
  createAnnotation,
  deleteAnnotation,
  readAnnotations,
  updateAnnotation,
} from '../dist/host/annotations.js';

const dir = await mkdtemp(path.join(tmpdir(), 'ticktoon-host-smoke-'));
const base = 'http://127.0.0.1:4000';

async function writeConfig(extra = {}) {
  await writeFile(path.join(dir, 'ticktoon.json'), JSON.stringify({
    width: 320,
    height: 180,
    fps: 30,
    duration: 10,
    entry: 'film.ts',
    timeline: 'timeline.json',
    ...extra,
  }));
}

try {
  await mkdir(path.join(dir, 'assets'), { recursive: true });
  await writeFile(path.join(dir, 'film.ts'), 'export function tick(frame: number): void {}\n');
  await writeFile(path.join(dir, 'assets', 'bgm.mp3'), new Uint8Array([1, 2, 3]));
  await writeFile(path.join(dir, 'assets', 'voice.mp3'), new Uint8Array([4, 5, 6]));
  await writeConfig();
  await writeFile(path.join(dir, 'timeline.json'), JSON.stringify({
    audio: [
      { src: 'assets/bgm.mp3', at: 0, role: 'bgm', volume: 0.4 },
      { src: 'assets/voice.mp3', at: 2, duration: 3, role: 'narration' },
    ],
    cues: [
      { text: 'second', start: 4, end: 5 },
      { text: 'first', start: 1, end: 2 },
    ],
  }));

  const payload = await buildFilmPayload(dir, base);
  assert.ok(payload.film, payload.error);
  const film = payload.film;
  assert.equal(film.audio.length, 2, 'both file events must reach the film payload');
  assert.equal(film.audio[0].src, `${base}/assets/bgm.mp3`, 'audio src must be rewritten to a same-origin URL');
  assert.equal(film.audio[0].duration, 10, 'omitted duration must default to the film end');
  assert.equal(film.audio[1].duration, 3, 'explicit duration must be preserved');
  assert.equal(film.cues.length, 2);
  assert.equal(film.cues[0].text, 'first', 'cues must be sorted by start time');
  assert.deepEqual(film.cues[0].chars, [], 'omitted chars must normalize to an empty array');

  await writeFile(path.join(dir, 'timeline.json'), JSON.stringify({
    audio: [{ src: 'assets/missing.mp3', at: 0, duration: 1 }],
    cues: [],
  }));
  const missing = await buildFilmPayload(dir, base);
  assert.ok(missing.error && missing.error.includes('missing.mp3'), 'a missing audio file must fail at project load');

  await rm(path.join(dir, 'timeline.json'));
  const missingTimeline = await buildFilmPayload(dir, base);
  assert.ok(missingTimeline.error && missingTimeline.error.includes('timeline.json'), 'a referenced timeline must exist');
  await writeFile(path.join(dir, 'timeline.json'), JSON.stringify({ audio: [], cues: [] }));

  await writeFile(path.join(dir, 'assets', 'city.glb'), new Uint8Array([1]));
  await writeFile(path.join(dir, 'film.ts'), "export function tick(frame: number): void { api.model('assets/city.glb'); }\n");
  const model = await buildFilmPayload(dir, base);
  assert.ok(model.film, model.error);

  await writeFile(path.join(dir, 'film.ts'), "export function tick(frame: number): void { api.model('assets/missing.glb'); }\n");
  const missingModel = await buildFilmPayload(dir, base);
  assert.ok(missingModel.error && missingModel.error.includes('FILM_MODEL_MISSING'), 'a missing model must fail before bundling');

  await writeFile(path.join(dir, 'film.ts'), 'export function tick(frame: number): void {}\n');
  await writeConfig({ resources: [{ type: 'image', name: 'outside', src: 'src/logo.png' }] });
  const outside = await buildFilmPayload(dir, base);
  assert.ok(outside.error && outside.error.includes('assets/'), 'resources outside assets/ must be rejected');

  const png = 'data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAwMCAO+/p9sAAAAASUVORK5CYII=';
  const first = await createAnnotation(dir, {
    time: 1.25,
    frame: 38,
    text: '标题太靠左',
    strokes: [{ points: [{ x: 0.1, y: 0.2 }, { x: 0.3, y: 0.3 }], color: '#ff5a5f', width: 0.004 }],
    image: png,
  });
  const created = await readAnnotations(dir);
  assert.equal(created.items[0]?.id, first.id);
  assert.equal(created.items[0]?.status, 'open');
  assert.ok((await readFile(path.join(dir, '.ticktoon', first.snapshot))).length > 0);

  await updateAnnotation(dir, first.id, { status: 'resolved' });
  assert.equal((await readAnnotations(dir)).items[0]?.status, 'resolved');
  assert.equal(await clearResolvedAnnotations(dir), 1);
  assert.equal((await readAnnotations(dir)).items.length, 0);

  const second = await createAnnotation(dir, {
    time: 2,
    frame: 60,
    strokes: [{ points: [{ x: 0.5, y: 0.5 }], color: '#ff5a5f', width: 0.004 }],
    image: png,
  });
  assert.equal(await deleteAnnotation(dir, second.id), true);
  assert.equal((await readAnnotations(dir)).items.length, 0);

  // The project's short contract belongs to the engine: compiling writes it, and
  // a copy of the long contract left behind by an older engine is archived
  // rather than deleted or left in the root to be auto-loaded.
  await writeFile(path.join(dir, 'AGENTS.md'), '# 旧版契约\n');
  await buildFilmPayload(dir, base);
  assert.match(await readFile(path.join(dir, 'README.md'), 'utf8'), /node_modules\/ticktoon\/docs\/AGENTS\.md/);
  assert.equal(await readFile(path.join(dir, '.ticktoon', 'AGENTS.legacy.md'), 'utf8'), '# 旧版契约\n');
  await assert.rejects(readFile(path.join(dir, 'AGENTS.md'), 'utf8'));
  // Calibration is compare-then-write, so a second pass changes nothing.
  assert.deepEqual(await syncProjectContract(dir), { readme: false, archived: null });

  await writeConfig({ timeline: 'timeline.json' });
  await writeFile(path.join(dir, 'timeline.json'), JSON.stringify({ audio: [{ src: 'assets/bgm.mp3', at: 0, duration: 1 }], cues: [] }));
  await writeFile(path.join(dir, 'film.ts'), 'export function tick(frame: number): void {}\n');
  const bundled = await bundleProjects(dir, path.join(dir, 'site'));
  assert.equal(bundled.errors.length, 0);
  assert.equal(bundled.projects.length, 1);
  const index = JSON.parse(await readFile(path.join(dir, 'site', 'projects.json'), 'utf8'));
  assert.equal(index.projects[0].name, path.basename(dir));
  const bundledFilm = JSON.parse(await readFile(path.join(dir, 'site', index.projects[0].film), 'utf8'));
  assert.equal(bundledFilm.audio[0].src, `projects/${encodeURIComponent(path.basename(dir))}/assets/bgm.mp3`);
  const manifest = JSON.parse(await readFile(path.join(dir, 'site', index.projects[0].sources), 'utf8'));
  assert.ok(manifest.files.some((file) => file.path === 'film.ts'));
  assert.ok(!manifest.files.some((file) => file.path.startsWith('site/')));
  assert.deepEqual(new Uint8Array(await readFile(path.join(dir, 'site', 'projects', path.basename(dir), 'assets', 'bgm.mp3'))), new Uint8Array([1, 2, 3]));

  const gallery = path.join(dir, 'gallery');
  for (const name of ['alpha', 'beta']) {
    const child = path.join(gallery, name);
    await mkdir(child, { recursive: true });
    await writeFile(path.join(child, 'ticktoon.json'), JSON.stringify({ width: 100, height: 100, fps: 30, duration: 1 }));
    await writeFile(path.join(child, 'film.ts'), 'export function tick(frame: number): void {}\n');
  }
  const collection = await bundleProjects(gallery, path.join(dir, 'collection-site'));
  assert.equal(collection.errors.length, 0);
  assert.deepEqual(collection.projects.map((project) => project.name), ['alpha', 'beta']);

  const server = createServer();
  const sockets = new WebSocketServer({ server });
  sockets.on('connection', (socket) => socket.on('message', (raw) => {
    const request = JSON.parse(raw.toString());
    socket.send(JSON.stringify({ id: request.id, result: { ok: true } }));
  }));
  await new Promise((resolve) => server.listen(0, '127.0.0.1', resolve));
  const port = server.address().port;
  const connection = await CdpConnection.open(`ws://127.0.0.1:${port}/devtools/page/test`);
  assert.deepEqual(await connection.send('Runtime.evaluate'), { ok: true });
  connection.close();
  await new Promise((resolve) => sockets.close(resolve));
  await new Promise((resolve) => server.close(resolve));

  console.log('host smoke ok: timeline, model assets, asset-root boundary, annotations, contract, bundle, CDP WebSocket');
} finally {
  await rm(dir, { recursive: true, force: true });
}
