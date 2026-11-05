import type { CodeClipData, Cue } from '../protocol.js';
import { defaultCanvasFactory, type CanvasFactory } from '../runtime/canvas.js';
import { clampTime, createSeededRng } from '../runtime/deterministic.js';
import { asTicktoonError, TicktoonError } from '../runtime/errors.js';
import { ResourceStore, type ResourceStoreOptions } from '../runtime/resources.js';
import type { CodeSceneApi } from './code-clip.js';
import type { IFrameClip } from './frame-clip.js';

interface ThreeObject {
  geometry?: { dispose(): void };
  material?: ThreeMaterial | ThreeMaterial[];
}
interface ThreeMaterial { dispose(): void; [key: string]: unknown }
interface ThreeScene {
  background: unknown;
  traverse(callback: (object: ThreeObject) => void): void;
}
interface ThreeCamera { lookAt(x: number, y: number, z: number): void }
interface ThreeRenderer {
  setPixelRatio(value: number): void;
  setSize(width: number, height: number, updateStyle?: boolean): void;
  setClearColor(color: number, alpha: number): void;
  outputColorSpace: unknown;
  compile(scene: ThreeScene, camera: ThreeCamera): void;
  render(scene: ThreeScene, camera: ThreeCamera): void;
  dispose(): void;
}

/** Host contract, deliberately independent of a specific Three package version. */
export interface ThreeModule {
  Scene: new () => ThreeScene;
  PerspectiveCamera: new (fov: number, aspect: number, near: number, far: number) => ThreeCamera;
  WebGLRenderer: new (options: Record<string, unknown>) => ThreeRenderer;
  Color: new (value: string) => unknown;
  SRGBColorSpace?: unknown;
}

export interface ThreeSceneApi extends CodeSceneApi {
  readonly scene: ThreeScene;
  readonly camera: ThreeCamera;
  readonly renderer: ThreeRenderer;
}
type ThreeUpdate = (api: ThreeSceneApi) => void;
type ThreeSetup = (three: ThreeModule, api: ThreeSceneApi) => ThreeUpdate | void;

export interface ThreeClipOptions extends ResourceStoreOptions {
  trackId?: string;
  renderScale?: number;
  canvasFactory?: CanvasFactory;
  three?: ThreeModule;
}

/** Independent WebGL lifecycle: setup once, then update solely from the current clip-local time. */
export class ThreeCodeClip implements IFrameClip {
  readonly id: string;
  readonly ready: Promise<void>;
  readonly canvas: HTMLCanvasElement;

  private readonly data: CodeClipData;
  private readonly trackId: string | undefined;
  private readonly resources: ResourceStore;
  private readonly three: ThreeModule;
  private readonly setup: ThreeSetup;
  private readonly cues: readonly Cue[];
  private scene: ThreeScene | null = null;
  private camera: ThreeCamera | null = null;
  private renderer: ThreeRenderer | null = null;
  private update: ThreeUpdate | undefined;
  private isReady = false;
  private disposed = false;

  constructor(data: CodeClipData, options: ThreeClipOptions = {}) {
    if (data.renderer !== 'three') throw new TicktoonError('ThreeCodeClip requires renderer: three', { clipId: data.id });
    if (!options.three) throw new TicktoonError('Three renderer requires a host-injected THREE module', { clipId: data.id });
    this.data = data;
    this.id = data.id;
    this.trackId = options.trackId;
    this.three = options.three;
    const scale = options.renderScale ?? 1;
    if (!Number.isFinite(scale) || scale <= 0) throw new TicktoonError(`Invalid Three renderScale: ${scale}`, { clipId: data.id });
    this.canvas = (options.canvasFactory ?? defaultCanvasFactory)(Math.round(data.width * scale), Math.round(data.height * scale));
    try {
      this.setup = new Function('THREE', 'api', `"use strict";\n${data.code}`) as ThreeSetup;
    } catch (error) {
      throw asTicktoonError(error, 'Three scene compilation failed', { clipId: data.id });
    }
    this.resources = new ResourceStore(options);
    this.cues = Object.freeze(data.cues.map((cue) => Object.freeze({ ...cue })));
    this.ready = this.resources.preload(data.resources, data.id).then(() => {
      if (this.disposed) throw new TicktoonError('Three clip was disposed during preload', { clipId: data.id });
      this.initialize();
      this.isReady = true;
      this.tick(0);
    }).catch((error) => {
      this.dispose();
      throw error;
    });
  }

  tick(time: number): HTMLCanvasElement {
    if (this.disposed || !this.scene || !this.camera || !this.renderer) {
      throw new TicktoonError('Cannot tick a disposed or uninitialized Three clip', { clipId: this.id });
    }
    if (!this.isReady) throw new TicktoonError('Await Three clip.ready before requesting frames', { clipId: this.id });
    const t = clampTime(time, this.data.duration);
    try {
      const result = this.update?.(this.api(t)) as unknown;
      if (result && typeof (result as PromiseLike<unknown>).then === 'function') {
        throw new Error('Three update returned a Promise; frame evaluation must be synchronous');
      }
      this.renderer.render(this.scene, this.camera);
      return this.canvas;
    } catch (error) {
      throw asTicktoonError(error, 'Three frame evaluation failed', {
        ...(this.trackId !== undefined ? { trackId: this.trackId } : {}),
        clipId: this.id,
        time: t,
      });
    }
  }

  dispose(): void {
    if (this.disposed) return;
    this.disposed = true;
    this.isReady = false;
    const geometries = new Set<unknown>();
    const materials = new Set<ThreeMaterial>();
    const textures = new Set<{ dispose(): void }>();
    this.scene?.traverse((object) => {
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
    this.renderer?.dispose();
    this.resources.dispose();
    this.scene = null;
    this.camera = null;
    this.renderer = null;
    this.canvas.width = 1;
    this.canvas.height = 1;
  }

  private initialize(): void {
    const renderer = new this.three.WebGLRenderer({
      canvas: this.canvas,
      alpha: true,
      antialias: true,
      preserveDrawingBuffer: true,
      powerPreference: 'high-performance',
    });
    this.renderer = renderer;
    renderer.setPixelRatio(1);
    renderer.setSize(this.canvas.width, this.canvas.height, false);
    if (this.three.SRGBColorSpace !== undefined) renderer.outputColorSpace = this.three.SRGBColorSpace;
    renderer.setClearColor(0, 0);
    this.scene = new this.three.Scene();
    if (this.data.background !== 'transparent') this.scene.background = new this.three.Color(this.data.background);
    this.camera = new this.three.PerspectiveCamera(38, this.data.width / this.data.height, 0.1, 100);
    this.update = this.setup(this.three, this.api(0)) ?? undefined;
    if (this.update !== undefined && typeof this.update !== 'function') {
      throw new Error('Three setup must return (api) => void or nothing');
    }
    renderer.compile(this.scene, this.camera);
  }

  private api(t: number): ThreeSceneApi {
    if (!this.scene || !this.camera || !this.renderer) throw new TicktoonError('Three scene is not initialized', { clipId: this.id });
    return Object.freeze({
      t,
      d: this.data.duration,
      W: this.data.width,
      H: this.data.height,
      cues: this.cues,
      seed: this.data.seed,
      rng: () => createSeededRng(this.data.seed),
      img: (id: string) => this.resources.image(id),
      scene: this.scene,
      camera: this.camera,
      renderer: this.renderer,
    });
  }
}
