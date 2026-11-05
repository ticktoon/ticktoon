import { createWebAVExport, type WebAVExportOptions, type WebAVModule } from '../src/io/webav-export.js';
import type { RuntimeComposition } from '../src/protocol.js';
import { loadThree } from './three-loader.js';

interface ExportWindow extends Window {
  __COMPOSITOR_READY__?: boolean;
  __COMPOSITOR_ERROR__?: string;
  __ticktoonExport?: (
    composition: unknown,
    options?: WebAVExportOptions,
  ) => Promise<ReadableStream<Uint8Array>>;
}

const host = window as ExportWindow;

try {
  const webav = (globalThis as unknown as Record<string, WebAVModule | undefined>)['av-cliper'];
  if (!webav?.AudioClip || !webav.MP4Clip || !webav.OffscreenSprite || !webav.Combinator) {
    throw new Error('Ticktoon 本地 WebAV 包未加载；请重新构建并检查 /webav.js');
  }
  host.__ticktoonExport = async (composition, options) => {
    const input = composition as RuntimeComposition;
    const needsThree = input.tracks?.some((track) => track.kind === 'visual' && track.clips.some((clip) => clip.renderer === 'three'));
    const three = needsThree ? await loadThree() : undefined;
    return createWebAVExport(composition, webav, { ...options, ...(three ? { three } : {}) });
  };
  host.__COMPOSITOR_READY__ = true;
} catch (error) {
  host.__COMPOSITOR_ERROR__ = error instanceof Error ? error.message : String(error);
}
