import { exportFilm, type ExportOptions } from '../src/io/export.js';
import type { Film } from '../src/protocol.js';
import { loadThree } from './three-loader.js';

interface ExportWindow extends Window {
  __TICKTOON_READY__?: boolean;
  __TICKTOON_ERROR__?: string;
  __ticktoonExport?: (
    film: unknown,
    options?: ExportOptions,
  ) => Promise<ReadableStream<Uint8Array>>;
}

const host = window as ExportWindow;

try {
  host.__ticktoonExport = async (film, options) => {
    const input = film as Film;
    const needsThree = Array.isArray(input?.needs) && input.needs.includes('three');
    const three = needsThree ? await loadThree() : undefined;
    return exportFilm(film, { ...options, ...(three ? { three } : {}) });
  };
  host.__TICKTOON_READY__ = true;
} catch (error) {
  host.__TICKTOON_ERROR__ = error instanceof Error ? error.message : String(error);
}
