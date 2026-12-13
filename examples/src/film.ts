import type { Film } from 'ticktoon';

/**
 * The showcase film: two independent 3D views, one WebGL context, composed
 * inside a single `tick(frame)`.
 *
 * Everything on screen is a function of the frame number. The terrain is a
 * vertex shader driven by one uniform, the orb is a fresnel shader plus a
 * wireframe shell, and the star field hashes its own index instead of drawing
 * random numbers, so frame 300 looks the same whether you played to it or
 * jumped straight there.
 */
export const film: Film = {
  width: 1280,
  height: 720,
  fps: 30,
  duration: 12,
  background: '#04060c',
  seed: 20261213,
  needs: ['three'],
  code: String.raw`
const { W, H, t, d, frame, fps } = api;
const THREE = api.THREE;

// A fixed hash, not a random sequence: the same index always yields the same
// number, whatever frame is being drawn.
function h1(i) {
  const x = Math.sin(i * 127.1 + 311.7) * 43758.5453;
  return x - Math.floor(x);
}

// ---------------------------------------------------------------- backdrop
const sky = ctx.createLinearGradient(0, 0, 0, H);
sky.addColorStop(0, '#04060c');
sky.addColorStop(0.52, '#07101d');
sky.addColorStop(1, '#02040a');
ctx.fillStyle = sky;
ctx.fillRect(0, 0, W, H);

// Stars twinkle on their own phase; position never moves between frames.
for (let i = 0; i < 380; i++) {
  const x = h1(i) * W;
  const y = h1(i + 91) * H * 0.8;
  const tw = 0.5 + 0.5 * Math.sin(t * (0.7 + h1(i + 17) * 2.6) + i * 1.7);
  const a = 0.25 + tw * 0.75 * (0.4 + h1(i + 33) * 0.6);
  ctx.fillStyle = 'rgba(190, 220, 255, ' + a.toFixed(3) + ')';
  const s = h1(i + 57) > 0.93 ? 2 : 1;
  ctx.fillRect(x, y, s, s);
}

// Horizon glow: a cool band where the terrain meets the void.
const glow = ctx.createRadialGradient(W * 0.5, H * 0.68, 0, W * 0.5, H * 0.68, W * 0.55);
glow.addColorStop(0, 'rgba(52, 112, 210, 0.20)');
glow.addColorStop(0.45, 'rgba(30, 70, 150, 0.08)');
glow.addColorStop(1, 'rgba(0, 0, 0, 0)');
ctx.fillStyle = glow;
ctx.fillRect(0, 0, W, H);

// ------------------------------------------------------------- 3D: terrain
const stage = api.three('stage', {
  rect: { x: 0, y: 0, width: W, height: H },
  fov: 46,
  near: 0.1,
  far: 240,
});

const terrain = api.cache('terrain', () => {
  const geometry = new THREE.PlaneGeometry(54, 54, 160, 160);
  const material = new THREE.ShaderMaterial({
    transparent: true,
    depthWrite: false,
    blending: THREE.AdditiveBlending,
    uniforms: { uTime: { value: 0 }, uAmp: { value: 1 } },
    vertexShader: [
      'uniform float uTime;',
      'uniform float uAmp;',
      'varying float vH;',
      'varying vec2 vUv;',
      'void main() {',
      '  vUv = uv;',
      '  vec3 p = position;',
      '  float r = length(p.xy);',
      '  float a = sin(r * 0.75 - uTime * 2.6) * exp(-r * 0.035);',
      '  float b = sin(p.x * 0.50 + uTime * 1.2) * cos(p.y * 0.45 - uTime * 0.9);',
      '  float mound = 1.9 * exp(-r * r * 0.015);',
      '  float h = (a * 2.9 + b * 0.55) * uAmp + mound;',
      '  p.z += h;',
      '  vH = h;',
      '  gl_Position = projectionMatrix * modelViewMatrix * vec4(p, 1.0);',
      '}',
    ].join('\n'),
    fragmentShader: [
      'uniform float uTime;',
      'varying float vH;',
      'varying vec2 vUv;',
      'void main() {',
      '  vec2 uv = vUv * 36.0;',
      '  vec2 g = abs(fract(uv) - 0.5) / fwidth(uv);',
      '  float line = 1.0 - min(min(g.x, g.y), 1.0);',
      '  float k = smoothstep(1.90, 3.60, vH);',
      '  vec3 cold = vec3(0.12, 0.44, 1.0);',
      '  vec3 warm = vec3(0.90, 0.97, 1.0);',
      '  vec3 col = mix(cold, warm, k);',
      '  float lift = smoothstep(-0.4, 2.8, vH);',
      '  vec3 tint = col * (0.38 + lift * 2.10);',
      '  float d = length(vUv - 0.5) * 2.0;',
      '  float ring = smoothstep(3.2, 0.0, abs(d * 27.0 - mod(uTime * 11.0, 33.0)));',
      '  float fade = 1.0 - smoothstep(0.34, 0.80, d);',
      '  vec3 lit = tint + ring * vec3(0.55, 0.85, 1.0) * 2.0;',
      '  gl_FragColor = vec4(lit, (line * 0.55 + lift * 0.14 + ring * line * 0.22) * fade);',
      '}',
    ].join('\n'),
  });
  const mesh = new THREE.Mesh(geometry, material);
  mesh.rotation.x = -Math.PI / 2;
  mesh.position.y = -3.2;
  stage.scene.add(mesh);
  return { mesh: mesh, material: material };
});

terrain.material.uniforms.uTime.value = t;
terrain.material.uniforms.uAmp.value = 0.72 + 0.48 * Math.sin(t * 0.45);
const orbit = t * 0.17;
stage.camera.position.set(Math.sin(orbit) * 27, 11.2 + Math.sin(t * 0.42) * 1.2, Math.cos(orbit) * 27);
stage.camera.lookAt(0, 0.9, 0);
stage.draw(ctx);

// ---------------------------------------------------------------- 3D: orb
const core = api.three('core', {
  rect: { x: W - 344, y: H - 344, width: 300, height: 300 },
  fov: 40,
  near: 0.1,
  far: 24,
});

const orb = api.cache('orb', () => {
  const geometry = new THREE.IcosahedronGeometry(1, 5);
  const material = new THREE.ShaderMaterial({
    transparent: true,
    depthWrite: false,
    uniforms: { uTime: { value: 0 } },
    vertexShader: [
      'varying vec3 vN;',
      'varying vec3 vV;',
      'void main() {',
      '  vec4 mv = modelViewMatrix * vec4(position, 1.0);',
      '  vN = normalize(normalMatrix * normal);',
      '  vV = normalize(-mv.xyz);',
      '  gl_Position = projectionMatrix * mv;',
      '}',
    ].join('\n'),
    fragmentShader: [
      'varying vec3 vN;',
      'varying vec3 vV;',
      'void main() {',
      '  float f = pow(1.0 - clamp(dot(vN, vV), 0.0, 1.0), 2.0);',
      '  vec3 inner = vec3(0.01, 0.06, 0.16);',
      '  vec3 rim = vec3(0.36, 0.76, 1.0);',
      '  vec3 col = mix(inner, rim, f) + rim * pow(f, 5.0) * 1.2;',
      '  gl_FragColor = vec4(col, 0.86 + f * 0.14);',
      '}',
    ].join('\n'),
  });
  const mesh = new THREE.Mesh(geometry, material);
  core.scene.add(mesh);

  const shell = new THREE.LineSegments(
    new THREE.EdgesGeometry(new THREE.IcosahedronGeometry(1.14, 0)),
    new THREE.LineBasicMaterial({ color: 0x66d9ff, transparent: true, opacity: 0.18 }),
  );
  core.scene.add(shell);
  core.camera.position.set(0, 0, 3.7);
  return { mesh: mesh, material: material, shell: shell };
});

orb.material.uniforms.uTime.value = t;
orb.mesh.rotation.set(Math.sin(t * 0.31) * 0.35, t * 0.52, 0);
orb.shell.rotation.set(t * 0.12, -t * 0.24, Math.cos(t * 0.2) * 0.3);
core.draw(ctx);

// Two thin arcs orbit the core in 2D, over the WebGL composite. A third of the
// detail at a fraction of the cost, and it stays crisp at any resolution.
const cx = W - 194;
const cy = H - 194;
ctx.save();
ctx.translate(cx, cy);
ctx.lineWidth = 1.4;
ctx.strokeStyle = 'rgba(108, 198, 255, 0.34)';
ctx.rotate(t * 0.30);
ctx.beginPath();
ctx.arc(0, 0, 122, -0.45, 1.15);
ctx.stroke();
ctx.rotate(-t * 0.62);
ctx.beginPath();
ctx.arc(0, 0, 134, 1.95, 3.35);
ctx.stroke();
ctx.restore();

// ------------------------------------------------------------------ vignette
const shade = ctx.createRadialGradient(W * 0.5, H * 0.54, H * 0.22, W * 0.5, H * 0.54, H * 0.98);
shade.addColorStop(0, 'rgba(0, 0, 0, 0)');
shade.addColorStop(1, 'rgba(0, 0, 0, 0.74)');
ctx.fillStyle = shade;
ctx.fillRect(0, 0, W, H);

// A scrim keeps the type legible when a bright ridge passes behind it.
const scrim = ctx.createLinearGradient(0, 0, 0, H * 0.46);
scrim.addColorStop(0, 'rgba(3, 6, 13, 0.78)');
scrim.addColorStop(0.62, 'rgba(3, 6, 13, 0.34)');
scrim.addColorStop(1, 'rgba(3, 6, 13, 0)');
ctx.fillStyle = scrim;
ctx.fillRect(0, 0, W, H * 0.46);

// The floor darkens toward the bottom edge so the near grid recedes.
const floor = ctx.createLinearGradient(0, H * 0.80, 0, H);
floor.addColorStop(0, 'rgba(2, 4, 9, 0)');
floor.addColorStop(1, 'rgba(2, 4, 9, 0.88)');
ctx.fillStyle = floor;
ctx.fillRect(0, H * 0.80, W, H * 0.20);

// --------------------------------------------------------------------- type
ctx.save();
ctx.textBaseline = 'alphabetic';
ctx.fillStyle = 'rgba(232, 243, 255, 0.96)';
ctx.font = '600 66px ui-sans-serif, system-ui, "Segoe UI", sans-serif';
if ('letterSpacing' in ctx) ctx.letterSpacing = '8px';
ctx.fillText('TICKTOON', 78, 104);

ctx.fillStyle = 'rgba(126, 196, 240, 0.86)';
ctx.font = '400 21px ui-monospace, SFMono-Regular, monospace';
if ('letterSpacing' in ctx) ctx.letterSpacing = '0.5px';
ctx.fillText('one film \u00b7 one tick(t) \u00b7 two 3D views', 80, 140);

ctx.fillStyle = 'rgba(150, 178, 205, 0.66)';
ctx.font = '400 15px ui-monospace, SFMono-Regular, monospace';
if ('letterSpacing' in ctx) ctx.letterSpacing = '0px';
ctx.textAlign = 'right';
ctx.fillText('frame ' + String(frame).padStart(4, '0') + ' / ' + Math.round(d * fps), W - 80, 58);
ctx.fillText('t = ' + t.toFixed(3) + 's', W - 80, 82);
ctx.restore();

// Progress: a hairline that reports the same number the frame was drawn from.
const p = t / d;
ctx.fillStyle = 'rgba(255, 255, 255, 0.10)';
ctx.fillRect(80, H - 48, W - 160, 2);
ctx.fillStyle = 'rgba(120, 206, 255, 0.92)';
ctx.fillRect(80, H - 48, (W - 160) * p, 2);

// Sound lands on the beat the picture is already on: same t, same frame.
if (frame > 0 && frame % 30 === 0) audio.sfx('pulse', { gain: 0.4 });
`,
};
