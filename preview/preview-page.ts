import type { Composition } from '../src/protocol.js';

const PAGE_TAG = 'ticktoon-preview-page';
const PANEL_TAG = 'ticktoon-preview-panel';
const byId = <T extends HTMLElement>(id: string) => document.getElementById(id) as T;
const panel = byId<HTMLIFrameElement>('panel');
const stage = byId<HTMLDivElement>('stage');
const errorLabel = byId<HTMLSpanElement>('error');
const status = byId<HTMLSpanElement>('status');

let composition: Composition | null = null;
let currentTime = 0;
let lastMtime = 0;
let lastTrackFile = '';
let pendingSeek: number | null = null;
let refreshGeneration = 0;
let previewOffline = false;

const post = (type: string, payload: Record<string, unknown> = {}) => {
  panel.contentWindow?.postMessage({ __source: PAGE_TAG, type, ...payload }, '*');
};

async function fetchJson(url: string): Promise<any> {
  const response = await fetch(url);
  if (!response.ok) throw new Error(`${url} → HTTP ${response.status}`);
  return response.json();
}

async function loadToPanel(generation: number): Promise<void> {
  const data = await fetchJson('/api/track?for=panel');
  if (generation !== refreshGeneration) return;
  const next = (data.composition ?? data) as Composition;
  stage.style.aspectRatio = `${next.width} / ${next.height}`;
  panel.style.aspectRatio = `${next.width} / ${next.height}`;
  post('load', { composition: next });
}

async function refreshAll(keepTime: boolean): Promise<void> {
  const generation = ++refreshGeneration;
  if (keepTime) pendingSeek = currentTime;
  try {
    const [raw, meta] = await Promise.all([fetchJson('/api/track'), fetchJson('/api/track-meta')]);
    if (generation !== refreshGeneration) return;
    composition = raw as Composition;
    lastMtime = meta.mtimeMs;
    lastTrackFile = meta.trackFile || lastTrackFile;
    errorLabel.textContent = '';
    await loadToPanel(generation);
  } catch (error) {
    if (generation === refreshGeneration) errorLabel.textContent = error instanceof Error ? error.message : String(error);
  }
}

window.addEventListener('message', (event: MessageEvent) => {
  if (event.source !== panel.contentWindow) return;
  const data = event.data as Record<string, any> | null;
  if (!data || data.__source !== PANEL_TAG) return;
  switch (data.type) {
    case 'ready':
      void refreshAll(false);
      break;
    case 'loaded':
      status.textContent = `${composition?.fps ?? '-'} fps · ${(Number(data.duration) || 0).toFixed(2)}s · 只读`;
      if (pendingSeek !== null) {
        post('seek', { time: pendingSeek });
        pendingSeek = null;
      }
      window.dispatchEvent(new Event('ticktoon-preview-loaded'));
      break;
    case 'time':
      currentTime = Number(data.time) || 0;
      break;
    case 'audio-error':
      errorLabel.textContent = `音频播放失败：${String(data.message || '浏览器拒绝了播放')}`;
      break;
    case 'error':
      errorLabel.textContent = String(data.message || '预览错误');
      break;
  }
});

setInterval(() => {
  void (async () => {
    try {
      const meta = await fetchJson('/api/track-meta');
      const reconnected = previewOffline;
      previewOffline = false;
      const projectChanged = meta.trackFile && meta.trackFile !== lastTrackFile;
      if (reconnected || projectChanged || (lastMtime && meta.mtimeMs !== lastMtime)) {
        status.textContent = reconnected ? '预览服务已恢复，正在重新加载…' : 'composition 已更新，正在重新加载…';
        await refreshAll(true);
      }
    } catch { previewOffline = true; }
  })();
}, 2000);

panel.src = '/preview-panel.html';
