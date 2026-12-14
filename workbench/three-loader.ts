import type { Film } from '../src/protocol.js';
import type { ThreeModule } from '../src/film/three-layer.js';

/** Preview-only heuristic so Canvas films do not download the Three chunk. */
export function filmMayUseThree(film: Film | null | undefined): boolean {
  const code = film?.code;
  return typeof code === 'string' && /\bapi\s*\.\s*(?:three|model|THREE|renderer)\b/.test(code);
}

export async function loadThree(): Promise<ThreeModule> {
  const scope = globalThis as unknown as { THREE?: ThreeModule };
  if (scope.THREE?.GLTFLoader) return scope.THREE;

  const [three, { GLTFLoader }] = await Promise.all([
    import('three'),
    import('three/examples/jsm/loaders/GLTFLoader.js'),
  ]);
  if (scope.THREE) {
    scope.THREE.GLTFLoader = GLTFLoader as unknown as NonNullable<ThreeModule['GLTFLoader']>;
    return scope.THREE;
  }
  const module = { ...three, GLTFLoader } as unknown as ThreeModule;
  scope.THREE = module;
  return module;
}
