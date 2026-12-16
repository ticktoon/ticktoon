// Builds showcases/cinematic-demo/assets/city.glb: a sparse virtual night city for the
// opener. The look is baked into vertex colors (unlit material), so the film
// only has to load the model and move the camera.
//
// Usage: node scripts/build-city-glb.mjs
import { writeFileSync, mkdirSync } from 'node:fs';
import { dirname, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

const here = dirname(fileURLToPath(import.meta.url));
const outFile = resolve(here, '../assets/city.glb');

const pos = [];
const col = [];
const index = [];

function h1(i) {
  const x = Math.sin(i * 127.1 + 311.7) * 43758.5453;
  return x - Math.floor(x);
}
const vsub = (a, b) => [a[0] - b[0], a[1] - b[1], a[2] - b[2]];
const vcross = (a, b) => [
  a[1] * b[2] - a[2] * b[1],
  a[2] * b[0] - a[0] * b[2],
  a[0] * b[1] - a[1] * b[0],
];
const vdot = (a, b) => a[0] * b[0] + a[1] * b[1] + a[2] * b[2];
function vnorm(a) {
  const l = Math.hypot(a[0], a[1], a[2]) || 1;
  return [a[0] / l, a[1] / l, a[2] / l];
}
const along = (p0, p1, p3, u, v) => [
  p0[0] + (p1[0] - p0[0]) * u + (p3[0] - p0[0]) * v,
  p0[1] + (p1[1] - p0[1]) * u + (p3[1] - p0[1]) * v,
  p0[2] + (p1[2] - p0[2]) * u + (p3[2] - p0[2]) * v,
];

function pushQuad(pts, color, outward) {
  let p = pts;
  let n = vnorm(vcross(vsub(p[1], p[0]), vsub(p[2], p[0])));
  if (vdot(n, outward) < 0) {
    p = [pts[0], pts[3], pts[2], pts[1]];
  }
  const base = pos.length / 3;
  for (const q of p) {
    pos.push(q[0], q[1], q[2]);
    col.push(color[0], color[1], color[2]);
  }
  index.push(base, base + 1, base + 2, base, base + 2, base + 3);
}

function offsetQuad(pts, outward, amount) {
  return pts.map((q) => [
    q[0] + outward[0] * amount,
    q[1] + outward[1] * amount,
    q[2] + outward[2] * amount,
  ]);
}

const WARM = [1.0, 0.8, 0.5];
const COOL = [0.78, 0.88, 1.0];
const WHITE = [0.95, 0.96, 0.95];

// Side face: dark facade plus a window grid and a lit roofline.
function addFace(p0, p1, p3, outward, color, seed, faceId, faceW, height, windows) {
  const p2 = [
    p1[0] + (p3[0] - p0[0]),
    p1[1] + (p3[1] - p0[1]),
    p1[2] + (p3[2] - p0[2]),
  ];
  pushQuad([p0, p1, p2, p3], color, outward);

  if (!windows) return;

  const cols = Math.max(1, Math.floor(faceW / 0.85));
  const rows = Math.max(1, Math.floor(height / 1.05));
  for (let c = 0; c < cols; c++) {
    for (let r = 0; r < rows; r++) {
      const id = seed * 97 + faceId * 31 + c * 13 + r * 7;
      if (h1(id) < 0.5) continue;
      const u0 = (c + 0.28) / cols;
      const u1 = (c + 0.72) / cols;
      const v0 = (r + 0.3) / rows;
      const v1 = (r + 0.7) / rows;
      const cell = along(p0, p1, p3, u0, v0);
      const cellB = along(p0, p1, p3, u1, v0);
      const cellC = along(p0, p1, p3, u1, v1);
      const cellD = along(p0, p1, p3, u0, v1);
      const tone = h1(id + 3.1);
      const base = tone > 0.45 ? WARM : tone > 0.18 ? COOL : WHITE;
      const glow = 0.5 + h1(id + 7.7) * 0.45;
      const c2 = [base[0] * glow, base[1] * glow, base[2] * glow];
      pushQuad(offsetQuad([cell, cellB, cellC, cellD], outward, 0.03), c2, outward);
    }
  }

  const trim = (v0, v1, color2) => {
    const q = [
      along(p0, p1, p3, 0, v0),
      along(p0, p1, p3, 1, v0),
      along(p0, p1, p3, 1, v1),
      along(p0, p1, p3, 0, v1),
    ];
    pushQuad(offsetQuad(q, outward, 0.035), color2, outward);
  };
  trim(0.972, 0.998, [0.035, 0.05, 0.065]);
}

function addBox(cx, baseY, cz, w, h, d, seed, options = {}) {
  const t = 0.8 + h1(seed * 3.3 + 1) * 0.4;
  const facade = [0.007 * t, 0.010 * t, 0.016 * t];
  const windows = options.windows !== false;
  const x0 = cx - w / 2;
  const x1 = cx + w / 2;
  const y0 = baseY;
  const y1 = baseY + h;
  const z0 = cz - d / 2;
  const z1 = cz + d / 2;

  addFace([x0, y0, z1], [x1, y0, z1], [x0, y1, z1], [0, 0, 1], facade, seed, 0, w, h, windows);
  addFace([x1, y0, z0], [x0, y0, z0], [x1, y1, z0], [0, 0, -1], facade, seed, 1, w, h, windows);
  addFace([x0, y0, z0], [x0, y0, z1], [x0, y1, z0], [-1, 0, 0], facade, seed, 2, d, h, windows);
  addFace([x1, y0, z1], [x1, y0, z0], [x1, y1, z1], [1, 0, 0], facade, seed, 3, d, h, windows);
  pushQuad(
    [[x0, y1, z1], [x1, y1, z1], [x1, y1, z0], [x0, y1, z0]],
    [0.016, 0.022, 0.032],
    [0, 1, 0],
  );
}

// Ground plane.
pushQuad(
  [[-300, -0.05, 170], [300, -0.05, 170], [300, -0.05, -260], [-300, -0.05, -260]],
  [0.003, 0.005, 0.008],
  [0, 1, 0],
);

// ------------------------------------------------------------- virtual city
// Sparse rows of office towers, tall cluster on the left, clear gaps.
{
  const rows = [
    { z: -14, hMin: 3.2, hMax: 6.5, wMin: 4.5, wMax: 8, dMin: 4, dMax: 7, gap: 6, skip: 0.45 },
    { z: -32, hMin: 6, hMax: 12, wMin: 5, wMax: 9, dMin: 4.5, dMax: 8, gap: 8, skip: 0.55 },
    { z: -52, hMin: 9, hMax: 18, wMin: 5.5, wMax: 10, dMin: 5, dMax: 9, gap: 10, skip: 0.62 },
  ];
  let i = 0;
  for (const row of rows) {
    let x = -92;
    while (x < 92) {
      const w = row.wMin + h1(i + 651) * (row.wMax - row.wMin);
      const d = row.dMin + h1(i + 701) * (row.dMax - row.dMin);
      const h = row.hMin + Math.pow(h1(i + 751), 1.3) * (row.hMax - row.hMin);
      const bz = row.z - h1(i + 851) * 6;
      const bx = -(x + w / 2);
      if (h1(i + 601) > row.skip) {
        const seed = i + 100;
        addBox(bx, 0, bz, w, h, d, seed);
        if (h > 7 && h1(i + 861) > 0.45) {
          const cw = w * (0.55 + h1(i + 871) * 0.2);
          const cd = d * (0.55 + h1(i + 881) * 0.2);
          const ch = 1.6 + h1(i + 891) * 2.8;
          addBox(bx, h, bz, cw, ch, cd, seed + 900);
          if (h > 11 && h1(i + 931) > 0.45) {
            const sh = 1.5 + h1(i + 941) * 3;
            addBox(bx, h + ch, bz, 0.5, sh, 0.5, seed + 950, { windows: false });
          }
        } else if (h > 10 && h1(i + 961) > 0.5) {
          const sh = 1.5 + h1(i + 971) * 2.5;
          addBox(bx, h, bz, 0.5, sh, 0.5, seed + 980, { windows: false });
        }
      }
      x += w + row.gap + h1(i + 901) * 8;
      i += 1;
    }
  }
}

// Distant carpet: dark silhouettes, no windows.
for (let n = 0; n < 60; n++) {
  const x = -(-150 + h1(n + 1001) * 300);
  const z = -85 - h1(n + 1051) * 55;
  const w = 3 + h1(n + 1101) * 5;
  const h = 2.5 + Math.pow(h1(n + 1151), 1.6) * 9;
  const d = 3 + h1(n + 1201) * 5;
  addBox(x, 0, z, w, h, d, 1000 + n, { windows: false });
}

// Ground lights: small, dim warm specks.
for (let n = 0; n < 90; n++) {
  const x = -(-85 + h1(n + 4001) * 170);
  const z = -6 - h1(n + 4101) * 52;
  const s = 0.1 + h1(n + 4201) * 0.14;
  const glow = 0.22 + h1(n + 4301) * 0.2;
  pushQuad(
    [[x - s, 0.06, z + s], [x + s, 0.06, z + s], [x + s, 0.06, z - s], [x - s, 0.06, z - s]],
    [WARM[0] * glow, WARM[1] * glow, WARM[2] * glow],
    [0, 1, 0],
  );
}

// ------------------------------------------------------------------ export
function align4(n) {
  return (n + 3) & ~3;
}

const chunks = [];
const views = [];
let byteOffset = 0;
function addView(array, target) {
  const buf = Buffer.from(array.buffer, array.byteOffset, array.byteLength);
  const padded = align4(byteOffset + buf.length) - byteOffset;
  chunks.push(buf);
  if (padded > buf.length) chunks.push(Buffer.alloc(padded - buf.length));
  const view = { buffer: 0, byteOffset, byteLength: buf.length, target };
  views.push(view);
  byteOffset += padded;
  return views.length - 1;
}

const positions = new Float32Array(pos);
const colors = new Float32Array(col);
const indices = new Uint32Array(index);
const positionView = addView(positions, 34962);
const colorView = addView(colors, 34962);
const indexView = addView(indices, 34963);

const min = [Infinity, Infinity, Infinity];
const max = [-Infinity, -Infinity, -Infinity];
for (let i = 0; i < pos.length; i += 3) {
  for (let a = 0; a < 3; a++) {
    min[a] = Math.min(min[a], pos[i + a]);
    max[a] = Math.max(max[a], pos[i + a]);
  }
}

const accessors = [
  { bufferView: positionView, componentType: 5126, count: positions.length / 3, type: 'VEC3', min, max },
  { bufferView: colorView, componentType: 5126, count: colors.length / 3, type: 'VEC3' },
  { bufferView: indexView, componentType: 5125, count: indices.length, type: 'SCALAR' },
];

const json = {
  asset: { version: '2.0', generator: 'ticktoon city builder' },
  extensionsUsed: ['KHR_materials_unlit'],
  scene: 0,
  scenes: [{ nodes: [0] }],
  nodes: [{ mesh: 0, name: 'city' }],
  meshes: [{
    primitives: [{
      attributes: { POSITION: 0, COLOR_0: 1 },
      indices: 2,
      material: 0,
    }],
  }],
  materials: [{
    name: 'city',
    extensions: { KHR_materials_unlit: {} },
    pbrMetallicRoughness: { baseColorFactor: [1, 1, 1, 1], metallicFactor: 0, roughnessFactor: 1 },
    doubleSided: false,
  }],
  accessors,
  bufferViews: views,
  buffers: [{ byteLength: byteOffset }],
};

const jsonBuffer = Buffer.from(JSON.stringify(json), 'utf8');
const jsonChunk = Buffer.alloc(align4(jsonBuffer.length), 0x20);
jsonBuffer.copy(jsonChunk);
const binBuffer = Buffer.concat(chunks);
const binChunk = Buffer.alloc(align4(binBuffer.length));
binBuffer.copy(binChunk);

const total = 12 + 8 + jsonChunk.length + 8 + binChunk.length;
const header = Buffer.alloc(12);
header.writeUInt32LE(0x46546c67, 0);
header.writeUInt32LE(2, 4);
header.writeUInt32LE(total, 8);
const jsonHeader = Buffer.alloc(8);
jsonHeader.writeUInt32LE(jsonChunk.length, 0);
jsonHeader.writeUInt32LE(0x4e4f534a, 4);
const binHeader = Buffer.alloc(8);
binHeader.writeUInt32LE(binChunk.length, 0);
binHeader.writeUInt32LE(0x004e4942, 4);

mkdirSync(dirname(outFile), { recursive: true });
writeFileSync(outFile, Buffer.concat([header, jsonHeader, jsonChunk, binHeader, binChunk]));
console.log(`city.glb written: ${(total / 1024).toFixed(1)} KB, ${positions.length / 3} vertices, ${indices.length / 3} triangles`);
