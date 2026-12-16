import { TicktoonError } from '../runtime/errors.js';

interface ThreeObject {
  geometry?: { dispose(): void };
  material?: ThreeMaterial | ThreeMaterial[];
}
interface ThreeMaterial { dispose(): void; [key: string]: unknown }

export interface ThreeObject3D {
  position?: { set(x: number, y: number, z: number): void };
  rotation?: { set(x: number, y: number, z: number): void };
  scale?: { set(x: number, y: number, z: number): void; setScalar?(value: number): void };
  traverse?(callback: (object: ThreeObject) => void): void;
  [key: string]: unknown;
}

export interface ThreeScene {
  background: unknown;
  add(object: unknown): void;
  remove(object: unknown): void;
  traverse(callback: (object: ThreeObject) => void): void;
}

export interface ThreeCamera {
  position: { set(x: number, y: number, z: number): void };
  near?: number;
  far?: number;
  lookAt(x: number, y: number, z: number): void;
  updateProjectionMatrix?(): void;
}

/**
 * Host contract, deliberately independent of a specific Three package version.
 *
 * One renderer serves the whole film, so everything below is shared state:
 * a property assigned by one film stays assigned for every later frame.
 */
export interface ThreeRenderer {
  readonly domElement: HTMLCanvasElement;
  /** Three's tone mapping enum, e.g. THREE.ACESFilmicToneMapping. */
  toneMapping: number;
  toneMappingExposure: number;
  autoClear: boolean;
  shadowMap: {
    enabled: boolean;
    /** Three's shadow map type enum: BasicShadowMap, PCFShadowMap, PCFSoftShadowMap, VSMShadowMap. */
    type: number;
    autoUpdate: boolean;
    needsUpdate: boolean;
  };
  /** Per-frame render counters; useful for judging the cost of a frame. */
  info: {
    render: { frame: number; calls: number; triangles: number; points: number; lines: number };
    memory: { geometries: number; textures: number };
  };
  capabilities: {
    isWebGL2?: boolean;
    maxTextureSize: number;
    getMaxAnisotropy(): number;
  };
  setPixelRatio(value: number): void;
  getPixelRatio(): number;
  setSize(width: number, height: number, updateStyle?: boolean): void;
  /** WebGL viewport/scissor coordinates use CSS pixels with a bottom-left origin. */
  setViewport(x: number, y: number, width: number, height: number): void;
  setScissor(x: number, y: number, width: number, height: number): void;
  setScissorTest(enabled: boolean): void;
  setClearColor(color: number, alpha: number): void;
  /** Redirects output; pass null to draw to the canvas again after a multi-pass sequence. */
  setRenderTarget(target: unknown, activeCubeFace?: number, activeMipmapLevel?: number): void;
  outputColorSpace: unknown;
  compile(scene: ThreeScene, camera: ThreeCamera): void;
  render(scene: ThreeScene, camera: ThreeCamera): void;
  dispose(): void;
  forceContextLoss(): void;
}

/** Minimal GLTFLoader shape used by the default model parser. */
export interface ThreeGLTFLoader {
  parse(
    data: ArrayBuffer,
    path: string,
    onLoad: (gltf: { scene: ThreeObject3D; animations?: Array<{ name?: string; duration: number }> }) => void,
    onError: (error: unknown) => void,
  ): void;
}

/** The Three core namespace handed to film code. Addons are host-injected. */
export interface ThreeModule {
  Scene: new () => ThreeScene;
  PerspectiveCamera: new (fov: number, aspect: number, near: number, far: number) => ThreeCamera;
  WebGLRenderer: new (options: Record<string, unknown>) => ThreeRenderer;
  Color: new (value: string) => unknown;
  SRGBColorSpace?: unknown;
  GLTFLoader?: new () => ThreeGLTFLoader;
  [key: string]: unknown;
}

export interface ThreeLayerRect {
  x: number;
  y: number;
  width: number;
  height: number;
}

export interface ThreeLayerOptions {
  /** Destination rectangle in logical film coordinates. Defaults to the whole frame. */
  rect?: ThreeLayerRect;
  /** Vertical field of view in degrees. */
  fov?: number;
  near?: number;
  far?: number;
  /** Opaque background for this layer only; omit to keep the layer transparent. */
  background?: string;
}

export interface ThreeLayer {
  readonly scene: ThreeScene;
  readonly camera: ThreeCamera;
  readonly rect: ThreeLayerRect;
  /** Renders this layer and composites it into the 2D context at its own rect. */
  draw(ctx: CanvasRenderingContext2D): void;
  dispose(): void;
}

export interface ThreeLayerHost {
  three: ThreeModule;
  renderer: ThreeRenderer;
  /** Logical film size, used to resolve the default rect and pixel scaling. */
  width: number;
  height: number;
  filmId: string;
}

/**
 * A 3D rectangle inside a frame. Every layer owns its camera and aspect
 * ratio, but all layers of a film share one WebGL context through
 * viewport and scissor, so one frame can place several independent 3D views.
 */
export function createThreeLayer(host: ThreeLayerHost, options: ThreeLayerOptions = {}): ThreeLayer {
  return new Layer(host, options);
}

class Layer implements ThreeLayer {
  readonly scene: ThreeScene;
  readonly camera: ThreeCamera;
  readonly rect: ThreeLayerRect;

  private readonly host: ThreeLayerHost;
  private disposed = false;

  constructor(host: ThreeLayerHost, options: ThreeLayerOptions) {
    this.host = host;
    this.rect = Object.freeze(resolveRect(options.rect, host.width, host.height));
    if (this.rect.width <= 0 || this.rect.height <= 0) {
      throw new TicktoonError('Three layer rect must have a positive size', { resourceId: host.filmId });
    }
    this.scene = new host.three.Scene();
    if (options.background) this.scene.background = new host.three.Color(options.background);
    this.camera = new host.three.PerspectiveCamera(
      options.fov ?? 38,
      this.rect.width / this.rect.height,
      options.near ?? 0.1,
      options.far ?? 100,
    );
  }

  draw(ctx: CanvasRenderingContext2D): void {
    if (this.disposed) throw new TicktoonError('Cannot draw a disposed Three layer', { resourceId: this.host.filmId });
    const renderer = this.host.renderer;
    const target = renderer.domElement;
    const pixelWidth = Math.max(1, ctx.canvas.width);
    const pixelHeight = Math.max(1, ctx.canvas.height);
    if (target.width !== pixelWidth || target.height !== pixelHeight) {
      renderer.setSize(pixelWidth, pixelHeight, false);
    }

    const scaleX = pixelWidth / this.host.width;
    const scaleY = pixelHeight / this.host.height;
    const x = clamp(Math.round(this.rect.x * scaleX), 0, pixelWidth - 1);
    const y = clamp(Math.round(this.rect.y * scaleY), 0, pixelHeight - 1);
    const width = clamp(Math.round(this.rect.width * scaleX), 1, pixelWidth - x);
    const height = clamp(Math.round(this.rect.height * scaleY), 1, pixelHeight - y);

    // A scissored render clears and rasterizes only this layer, so neighbouring
    // layers on the shared context stay untouched.
    renderer.setViewport(x, pixelHeight - y - height, width, height);
    renderer.setScissor(x, pixelHeight - y - height, width, height);
    renderer.setScissorTest(true);
    try {
      renderer.render(this.scene, this.camera);
    } finally {
      renderer.setScissorTest(false);
    }

    ctx.save();
    ctx.setTransform(1, 0, 0, 1, 0, 0);
    ctx.drawImage(target, x, y, width, height, x, y, width, height);
    ctx.restore();
  }

  dispose(): void {
    if (this.disposed) return;
    this.disposed = true;
    const geometries = new Set<unknown>();
    const materials = new Set<ThreeMaterial>();
    const textures = new Set<{ dispose(): void }>();
    this.scene.traverse((object) => {
      if (object.geometry) geometries.add(object.geometry);
      for (const material of Array.isArray(object.material) ? object.material : [object.material]) {
        if (material) materials.add(material);
      }
    });
    for (const material of materials) {
      for (const value of Object.values(material)) {
        if (value && typeof value === 'object' && 'isTexture' in value && 'dispose' in value) {
          textures.add(value as { dispose(): void });
        }
      }
    }
    for (const geometry of geometries) (geometry as { dispose(): void }).dispose();
    for (const texture of textures) texture.dispose();
    for (const material of materials) material.dispose();
  }
}

function resolveRect(rect: ThreeLayerRect | undefined, width: number, height: number): ThreeLayerRect {
  if (!rect) return { x: 0, y: 0, width, height };
  const x = finite(rect.x);
  const y = finite(rect.y);
  const w = finite(rect.width);
  const h = finite(rect.height);
  if (w <= 0 || h <= 0) {
    throw new TicktoonError(`Three layer rect must have a positive size, received ${w}x${h}`);
  }
  return { x, y, width: w, height: h };
}

function finite(value: number): number {
  if (typeof value !== 'number' || !Number.isFinite(value)) {
    throw new TicktoonError(`Three layer rect values must be finite, received ${String(value)}`);
  }
  return value;
}

function clamp(value: number, min: number, max: number): number {
  return Math.min(Math.max(value, min), max);
}
