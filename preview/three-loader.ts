import type { ThreeModule } from '../src/clip/three-layer.js';

export async function loadThree(): Promise<ThreeModule> {
  const scope = globalThis as unknown as { THREE?: ThreeModule };
  if (scope.THREE) return scope.THREE;
  const moduleUrl = '/three.module.js';
  const module = await import(/* @vite-ignore */ moduleUrl) as ThreeModule;
  scope.THREE = module;
  return module;
}
