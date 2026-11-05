import type { RuntimeClip, RuntimeComposition, RuntimeTrack } from '../src/protocol.js';

const PAGE_TAG = 'ticktoon-preview-page';
const PANEL_TAG = 'ticktoon-preview-panel';
const byId = <T extends HTMLElement>(id: string) => document.getElementById(id) as T;
const panel = byId<HTMLIFrameElement>('panel');
const stage = byId<HTMLDivElement>('stage');
const lanes = byId<HTMLDivElement>('lanes');
const context = byId<HTMLDivElement>('context');
const errorLabel = byId<HTMLSpanElement>('error');
const status = byId<HTMLSpanElement>('status');

let composition: RuntimeComposition | null = null;
let duration = 0;
let currentTime = 0;
let lastMtime = 0;
let pendingSeek: number | null = null;
let refreshGeneration = 0;
let changeScreenshotUrl = '';

const post = (type: string, payload: Record<string, unknown> = {}) => {
  panel.contentWindow?.postMessage({ __source: PAGE_TAG, type, ...payload }, '*');
};

function formatTime(time: number): string {
  const minutes = Math.floor(Math.max(0, time) / 60);
  const seconds = (Math.max(0, time) % 60).toFixed(1).padStart(4, '0');
  return `${String(minutes).padStart(2, '0')}:${seconds}`;
}

async function fetchJson(url: string): Promise<any> {
  const response = await fetch(url);
  if (!response.ok) throw new Error(`${url} → HTTP ${response.status}`);
  return response.json();
}

async function loadToPanel(generation: number): Promise<void> {
  const data = await fetchJson('/api/track?for=panel');
  if (generation !== refreshGeneration) return;
  const next = (data.composition ?? data) as RuntimeComposition;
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
    composition = raw as RuntimeComposition;
    lastMtime = meta.mtimeMs;
    errorLabel.textContent = '';
    await loadToPanel(generation);
  } catch (error) {
    if (generation === refreshGeneration) errorLabel.textContent = error instanceof Error ? error.message : String(error);
  }
}

function renderLanes(): void {
  lanes.replaceChildren();
  if (!composition || !duration) return;
  const playhead = document.createElement('div');
  playhead.id = 'playhead';
  for (const track of composition.tracks) {
    const lane = document.createElement('div');
    lane.className = 'lane';
    const label = document.createElement('div');
    label.className = 'label';
    label.textContent = track.id;
    const rail = document.createElement('div');
    rail.className = 'rail';
    rail.addEventListener('click', (event) => {
      if (event.target !== rail) return;
      const rect = rail.getBoundingClientRect();
      post('seek', { time: (event.clientX - rect.left) / rect.width * duration });
    });
    for (const clip of track.clips) {
      const element = document.createElement('div');
      element.className = `clip ${clip.type}`;
      element.style.left = `${clip.start / duration * 100}%`;
      element.style.width = `${Math.max(0.8, clip.duration / duration * 100)}%`;
      element.textContent = clip.id;
      element.title = `${clip.type} · ${formatTime(clip.start)} → ${formatTime(clip.start + clip.duration)}`;
      element.addEventListener('click', (event) => {
        event.stopPropagation();
        lanes.querySelectorAll('.clip.selected').forEach((node) => node.classList.remove('selected'));
        element.classList.add('selected');
        showContext(track, clip);
        post('seek', { time: clip.start });
      });
      if (clip.type === 'code' || clip.type === 'subtitle') {
        for (const cue of clip.cues) {
          const marker = document.createElement('span');
          marker.className = 'cue';
          marker.style.left = `${cue.start / clip.duration * 100}%`;
          marker.title = `${formatTime(clip.start + cue.start)} · ${cue.text}`;
          element.appendChild(marker);
        }
      }
      rail.appendChild(element);
    }
    lane.append(label, rail);
    lanes.appendChild(lane);
  }
  lanes.appendChild(playhead);
  movePlayhead();
}

function showContext(track: RuntimeTrack, clip: RuntimeClip): void {
  context.textContent = JSON.stringify({
    t: clip.start,
    track: track.id,
    clip: clip.id,
    duration: clip.duration,
    ...(clip.type === 'code' ? { cues: clip.cues, code: clip.code } : {}),
    ...(clip.type === 'subtitle' ? { cues: clip.cues, style: clip.style } : {}),
    ...(clip.type === 'audio' || clip.type === 'video' ? { src: clip.src } : {}),
  }, null, 2);
}

function showChangeRequest(data: Record<string, any>): void {
  if (changeScreenshotUrl) URL.revokeObjectURL(changeScreenshotUrl);
  changeScreenshotUrl = '';
  context.replaceChildren();
  const title = document.createElement('strong');
  title.textContent = '圈选改写请求（不会自动修改代码）';
  const description = document.createElement('textarea');
  description.placeholder = '描述这个区域需要怎样修改…';
  const copy = document.createElement('button');
  copy.textContent = '复制 JSON 改写上下文';
  copy.addEventListener('click', () => {
    const request = { ...data.request, desc: description.value };
    const text = JSON.stringify({ request, clip: data.clip }, null, 2);
    if (!navigator.clipboard) {
      errorLabel.textContent = '当前上下文不能使用剪贴板，请手动复制下方 JSON';
      return;
    }
    void navigator.clipboard.writeText(text).then(() => {
      status.textContent = '改写上下文已复制；截图可单独下载';
    }).catch((error) => {
      errorLabel.textContent = error instanceof Error ? error.message : String(error);
    });
  });
  context.append(title, description, copy);
  if (data.screenshot instanceof Blob) {
    changeScreenshotUrl = URL.createObjectURL(data.screenshot);
    const image = document.createElement('img');
    image.src = changeScreenshotUrl;
    image.alt = '圈选时刻的完整画面';
    const download = document.createElement('a');
    download.href = changeScreenshotUrl;
    download.download = `ticktoon-${Number(data.request?.t ?? 0).toFixed(3)}.png`;
    download.textContent = '下载截图';
    context.append(download, image);
  }
  const pre = document.createElement('pre');
  pre.textContent = JSON.stringify({ request: data.request, clip: data.clip }, null, 2);
  context.appendChild(pre);
}

function movePlayhead(): void {
  const playhead = document.getElementById('playhead');
  const firstRail = lanes.querySelector<HTMLElement>('.rail');
  if (!playhead || !firstRail || !duration) return;
  playhead.style.display = 'block';
  playhead.style.left = `${firstRail.offsetLeft + firstRail.offsetWidth * currentTime / duration}px`;
  playhead.style.height = `${lanes.scrollHeight}px`;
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
      duration = Number(data.duration) || 0;
      status.textContent = `${composition?.fps ?? '-'} fps · ${duration.toFixed(2)}s · 只读`;
      renderLanes();
      if (pendingSeek !== null) {
        post('seek', { time: pendingSeek });
        pendingSeek = null;
      }
      break;
    case 'time':
      currentTime = Number(data.time) || 0;
      if (data.duration) duration = Number(data.duration);
      movePlayhead();
      break;
    case 'error':
      errorLabel.textContent = String(data.message || '预览错误');
      break;
    case 'change-request':
      showChangeRequest(data);
      break;
  }
});

setInterval(() => {
  void (async () => {
    try {
      const meta = await fetchJson('/api/track-meta');
      if (lastMtime && meta.mtimeMs !== lastMtime) {
        status.textContent = 'composition 已更新，正在重新加载…';
        await refreshAll(true);
      }
    } catch { /* The task server may have shut down. */ }
  })();
}, 2000);

panel.src = '/preview-panel.html';
