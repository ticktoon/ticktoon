import { exportComposition, type ExportOptions } from '../src/io/export.js';
import type { Composition } from '../src/protocol.js';
import { loadThree } from './three-loader.js';

interface ExportWindow extends Window {
  __COMPOSITOR_READY__?: boolean;
  __COMPOSITOR_ERROR__?: string;
  __ticktoonExport?: (
    composition: unknown,
    options?: ExportOptions,
  ) => Promise<ReadableStream<Uint8Array>>;
}

const host = window as ExportWindow;

try {
  host.__ticktoonExport = async (composition, options) => {
    const input = composition as Composition;
    const needsThree = Array.isArray(input?.scenes)
      && input.scenes.some((scene) => Array.isArray(scene?.needs) && scene.needs.includes('three'));
    const three = needsThree ? await loadThree() : undefined;
    return exportComposition(composition, { ...options, ...(three ? { three } : {}) });
  };
  host.__COMPOSITOR_READY__ = true;
} catch (error) {
  host.__COMPOSITOR_ERROR__ = error instanceof Error ? error.message : String(error);
}
