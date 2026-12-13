import type { AssetStream } from '../runtime/asset-stream.js';
import { TicktoonError } from '../runtime/errors.js';
import type { ThreeLayer, ThreeLayerOptions, ThreeLayerRect, ThreeModule, ThreeObject3D } from './three-layer.js';

export interface ModelAnimationClip {
  name?: string;
  duration: number;
  [key: string]: unknown;
}

export interface ModelAsset {
  root: ThreeObject3D;
  animations?: readonly ModelAnimationClip[];
}

export type ModelParser = (input: {
  bytes: Uint8Array;
  src: string;
  three: ThreeModule;
}) => Promise<ModelAsset>;

export type Vec3 = readonly [number, number, number];

export interface ModelOptions {
  /** Destination rect for the model layer; defaults to the whole frame. */
  rect?: ThreeLayerRect;
  /** Vertical field of view for the model layer camera. */
  fov?: number;
  /** Per-frame camera override; position and target are film-world units. */
  camera?: { position: Vec3; lookAt: Vec3 };
  position?: Vec3;
  rotation?: Vec3;
  scale?: number | Vec3;
  /** Clip name or numeric index. Omit for the model's current/rest state. */
  animation?: string | number;
  /** Absolute film time at which the clip starts. Defaults to 0. */
  start?: number;
  /** Offset into the clip in seconds. Defaults to 0. */
  offset?: number;
  /** Playback speed applied to global elapsed time. Defaults to 1. */
  speed?: number;
  /** Defaults to true; false clamps at the end of the clip. */
  loop?: boolean;
}

interface ModelInstance {
  root: ThreeObject3D;
  layer: ThreeLayer;
  animations: readonly ModelAnimationClip[];
  mixer: any;
  action: any;
  activeClip: ModelAnimationClip | null;
}

interface ModelHost {
  three: ThreeModule | undefined;
  loadData(src: string): Promise<Uint8Array>;
  createLayer(key: string, options?: ThreeLayerOptions): ThreeLayer;
  releaseLayer(key: string): void;
}

/**
 * One-line model component: `api.model(src)` loads/parses the asset through the
 * group stream, applies per-frame transform, and draws its internal layer at
 * the call site. The caller never supplies a layer, group, or rebuild callback.
 */
export class ModelManager {
  constructor(
    private readonly host: ModelHost,
    private readonly stream: AssetStream,
    private readonly parser: ModelParser | undefined,
  ) {}

  draw(ctx: CanvasRenderingContext2D, src: string, options: ModelOptions = {}, time = 0): void {
    const three = this.host.three;
    if (!three) throw new TicktoonError("Film calls model() but no Three module was injected");
    const groupId = `model:${src}`;
    const layerKey = `__model:${src}`;
    if (!this.stream.has(groupId)) {
      const layerOptions: ThreeLayerOptions = {
        ...(options.rect ? { rect: options.rect } : {}),
        ...(options.fov !== undefined ? { fov: options.fov } : {}),
      };
      this.stream.register<ModelInstance>({
        id: groupId,
        bytes: estimateModelBytes,
        build: async () => {
          const bytes = await this.host.loadData(src);
          const asset = await (this.parser ?? parseInjectedGLTF)({ bytes, src, three });
          const root = asset.root;
          let layer: ThreeLayer;
          try {
            layer = this.host.createLayer(layerKey, layerOptions);
            layer.scene.add(root);
            prepareDefaultView(three, layer, root);
          } catch (error) {
            this.host.releaseLayer(layerKey);
            throw error;
          }
          const animations = asset.animations ?? [];
          const mixer = animations.length > 0 && (three as any).AnimationMixer
            ? new (three as any).AnimationMixer(root)
            : undefined;
          return { root, layer, animations, mixer, action: null, activeClip: null };
        },
        dispose: () => {
          this.host.releaseLayer(layerKey);
        },
      });
    }

    const instance = this.stream.use<ModelInstance>(groupId);
    applyTransform(instance.root, options);
    applyAnimation(three, instance, options, time);
    if (options.camera) {
      const camera = instance.layer.camera;
      camera.position.set(...options.camera.position);
      camera.lookAt(...options.camera.lookAt);
    }
    instance.layer.draw(ctx);
  }
}

async function parseInjectedGLTF({ bytes, src, three }: {
  bytes: Uint8Array;
  src: string;
  three: ThreeModule;
}): Promise<ModelAsset> {
  const Loader = three.GLTFLoader;
  if (!Loader) {
    throw new TicktoonError(
      'GLB parsing requires a host-injected THREE.GLTFLoader or PlayerOptions.modelParser',
      { resourceId: src },
    );
  }
  const copy = new Uint8Array(bytes.byteLength);
  copy.set(bytes);
  const loader = new Loader();
  return new Promise<ModelAsset>((resolve, reject) => {
    loader.parse(copy.buffer, src, (gltf) => resolve({
      root: gltf.scene,
      animations: gltf.animations ?? [],
    }), reject);
  });
}

function applyTransform(root: ThreeObject3D, options: ModelOptions): void {
  const p = options.position ?? [0, 0, 0];
  const r = options.rotation ?? [0, 0, 0];
  root.position?.set(p[0], p[1], p[2]);
  root.rotation?.set(r[0], r[1], r[2]);
  if (typeof options.scale === 'number') root.scale?.setScalar?.(options.scale);
  else if (options.scale) root.scale?.set(options.scale[0], options.scale[1], options.scale[2]);
  else root.scale?.set?.(1, 1, 1);
}

function applyAnimation(
  three: ThreeModule,
  instance: ModelInstance,
  options: ModelOptions,
  time: number,
): void {
  if (options.animation === undefined) return;
  if (!instance.mixer) {
    throw new TicktoonError('Model animation was requested but no AnimationMixer or clips are available');
  }

  let clip: ModelAnimationClip | undefined;
  if (typeof options.animation === 'number') {
    clip = instance.animations[options.animation];
  } else {
    clip = instance.animations.find((candidate) => candidate.name === options.animation);
  }
  if (!clip) {
    const available = instance.animations.map((candidate, index) => `${index}:${candidate.name ?? '<unnamed>'}`).join(', ');
    throw new TicktoonError(`Animation clip "${String(options.animation)}" not found; available: ${available || '<none>'}`);
  }

  if (instance.activeClip !== clip) {
    const T = three as any;
    instance.mixer.stopAllAction();
    const action = instance.mixer.clipAction(clip);
    action.reset();
    const loop = options.loop !== false;
    action.setLoop(loop ? T.LoopRepeat : T.LoopOnce, loop ? Infinity : 1);
    action.clampWhenFinished = !loop;
    action.play();
    instance.action = action;
    instance.activeClip = clip;
  }

  const start = nonNegative(options.start ?? 0, 'animation.start');
  const offset = nonNegative(options.offset ?? 0, 'animation.offset');
  const speed = nonNegative(options.speed ?? 1, 'animation.speed');
  const localTime = Math.max(0, (time - start) * speed + offset);
  // setTime resets mixer/action time before evaluating, so repeated seeks and
  // failed-frame retries cannot accumulate deltaTime.
  instance.mixer.setTime(localTime);
}

function nonNegative(value: number, field: string): number {
  if (!Number.isFinite(value) || value < 0) {
    throw new TicktoonError(`${field} must be a non-negative finite number`);
  }
  return value;
}

function prepareDefaultView(three: ThreeModule, layer: ThreeLayer, root: ThreeObject3D): void {
  const T = three as any;
  const scene = layer.scene as any;
  if (T.HemisphereLight) {
    try { scene.add(new T.HemisphereLight(0xffffff, 0x202838, 1.8)); } catch { /* optional */ }
  }
  if (T.DirectionalLight) {
    try {
      const light = new T.DirectionalLight(0xffffff, 2.4);
      light.position?.set(4, 8, 6);
      scene.add(light);
    } catch { /* optional */ }
  }

  const camera = layer.camera;
  const box = T.Box3 && T.Vector3 ? new T.Box3().setFromObject(root) : null;
  const center = box?.getCenter(new T.Vector3()) as { x: number; y: number; z: number } | undefined;
  const size = box?.getSize(new T.Vector3()) as { x: number; y: number; z: number } | undefined;
  const maxDimension = size ? Math.max(size.x, size.y, size.z) : 0;
  if (center && Number.isFinite(maxDimension) && maxDimension > 0) {
    const distance = maxDimension / (2 * Math.tan((38 * Math.PI) / 360)) * 1.35;
    camera.position.set(center.x, center.y, center.z + distance);
    camera.near = Math.max(0.01, distance / 100);
    camera.far = distance * 100;
    camera.updateProjectionMatrix?.();
    camera.lookAt(center.x, center.y, center.z);
  } else {
    camera.position.set(0, 1, 6);
    camera.lookAt(0, 0, 0);
  }
}

function estimateModelBytes(instance: ModelInstance): number {
  const geometries = new Set<any>();
  const materials = new Set<any>();
  const textures = new Set<any>();
  let geometryBytes = 0;

  instance.root.traverse?.((object: any) => {
    if (object.geometry && !geometries.has(object.geometry)) {
      geometries.add(object.geometry);
      const attributes = object.geometry.attributes ?? {};
      for (const attribute of Object.values(attributes) as any[]) {
        if (attribute?.array?.byteLength) geometryBytes += attribute.array.byteLength;
      }
      if (object.geometry.index?.array?.byteLength) geometryBytes += object.geometry.index.array.byteLength;
    }
    const list = Array.isArray(object.material) ? object.material : object.material ? [object.material] : [];
    for (const material of list) {
      if (!material || materials.has(material)) continue;
      materials.add(material);
      for (const value of Object.values(material)) {
        if (value && typeof value === 'object' && (value as any).isTexture) textures.add(value);
      }
    }
  });

  let textureBytes = 0;
  for (const texture of textures) {
    const image = texture.image as { width?: number; height?: number } | undefined;
    const width = image?.width ?? 0;
    const height = image?.height ?? 0;
    if (width > 0 && height > 0) textureBytes += width * height * 4 * 1.33;
  }
  return geometryBytes + textureBytes;
}
