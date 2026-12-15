import { mkdir, readFile, rename, rm, writeFile } from 'node:fs/promises';
import path from 'node:path';
import { randomUUID } from 'node:crypto';

export type AnnotationStatus = 'open' | 'resolved' | 'dismissed';

export interface AnnotationPoint {
  /** Normalized 0..1 in film coordinates. */
  x: number;
  y: number;
}

export interface AnnotationStroke {
  points: AnnotationPoint[];
  color: string;
  /** Stroke width as a fraction of film width. */
  width: number;
}

export interface AnnotationItem {
  id: string;
  time: number;
  frame: number;
  text: string;
  strokes: AnnotationStroke[];
  /** Project-relative path under .ticktoon, e.g. "annotations/ann-....png". */
  snapshot: string;
  status: AnnotationStatus;
  createdAt: string;
  resolvedAt?: string;
}

export interface AnnotationStore {
  version: 1;
  items: AnnotationItem[];
}

export interface CreateAnnotationInput {
  time: number;
  frame: number;
  text?: string;
  strokes: unknown;
  image: string;
}

const STATE_DIR = '.ticktoon';
const FILE = 'annotations.json';
const IMAGE_DIR = 'annotations';
const MAX_TEXT = 2000;
const MAX_IMAGE_BYTES = 8 * 1024 * 1024;
const MAX_STROKES = 200;
const MAX_POINTS = 4000;
const PNG_DATA_URL = /^data:image\/png;base64,(.+)$/s;

function stateDir(project: string): string {
  return path.join(project, STATE_DIR);
}

function storeFile(project: string): string {
  return path.join(stateDir(project), FILE);
}

function imageDir(project: string): string {
  return path.join(stateDir(project), IMAGE_DIR);
}

function emptyStore(): AnnotationStore {
  return { version: 1, items: [] };
}

function clamp01(value: number): number {
  return Math.max(0, Math.min(1, value));
}

function finite(value: unknown, label: string): number {
  if (typeof value !== 'number' || !Number.isFinite(value)) throw new Error(`${label} 必须是有限数字`);
  return value;
}

function status(value: unknown): AnnotationStatus {
  if (value === 'open' || value === 'resolved' || value === 'dismissed') return value;
  throw new Error(`未知圈注状态：${String(value)}`);
}

function normalizeText(value: unknown): string {
  if (value === undefined) return '';
  if (typeof value !== 'string') throw new Error('圈注描述必须是字符串');
  return value.trim().slice(0, MAX_TEXT);
}

function normalizeStrokes(input: unknown): AnnotationStroke[] {
  if (!Array.isArray(input) || input.length === 0) throw new Error('圈注至少需要一笔');
  if (input.length > MAX_STROKES) throw new Error(`圈注笔迹过多（最多 ${MAX_STROKES} 笔）`);
  const strokes: AnnotationStroke[] = [];
  let points = 0;
  for (const raw of input) {
    if (!raw || typeof raw !== 'object') throw new Error('圈注笔迹格式错误');
    const stroke = raw as { points?: unknown; color?: unknown; width?: unknown };
    if (!Array.isArray(stroke.points) || stroke.points.length === 0) throw new Error('圈注笔迹缺少点');
    points += stroke.points.length;
    if (points > MAX_POINTS) throw new Error(`圈注点数过多（最多 ${MAX_POINTS} 点）`);
    const normalized: AnnotationPoint[] = [];
    for (const rawPoint of stroke.points) {
      if (!rawPoint || typeof rawPoint !== 'object') throw new Error('圈注点格式错误');
      const point = rawPoint as { x?: unknown; y?: unknown };
      normalized.push({
        x: clamp01(finite(point.x, '圈注点 x')),
        y: clamp01(finite(point.y, '圈注点 y')),
      });
    }
    strokes.push({
      points: normalized,
      color: typeof stroke.color === 'string' && stroke.color.trim() ? stroke.color.trim().slice(0, 32) : '#ff5a5f',
      width: typeof stroke.width === 'number' && Number.isFinite(stroke.width)
        ? Math.max(0.0005, Math.min(0.05, stroke.width))
        : 0.004,
    });
  }
  return strokes;
}

function decodeImage(value: unknown): Buffer {
  if (typeof value !== 'string') throw new Error('圈注缺少截图');
  const match = PNG_DATA_URL.exec(value);
  if (!match) throw new Error('圈注截图必须是 PNG data URL');
  const buffer = Buffer.from(match[1]!, 'base64');
  if (buffer.byteLength === 0 || buffer.byteLength > MAX_IMAGE_BYTES) {
    throw new Error(`圈注截图大小必须在 1 字节到 ${MAX_IMAGE_BYTES} 字节之间`);
  }
  return buffer;
}

export async function readAnnotations(project: string): Promise<AnnotationStore> {
  let raw: string;
  try {
    raw = await readFile(storeFile(project), 'utf8');
  } catch {
    return emptyStore();
  }
  let parsed: unknown;
  try {
    parsed = JSON.parse(raw);
  } catch (error) {
    throw new Error(`.ticktoon/annotations.json 不是合法 JSON：${error instanceof Error ? error.message : String(error)}`);
  }
  const store = parsed as Partial<AnnotationStore>;
  if (!store || store.version !== 1 || !Array.isArray(store.items)) {
    throw new Error('.ticktoon/annotations.json 格式不正确');
  }
  return { version: 1, items: store.items as AnnotationItem[] };
}

async function writeAnnotations(project: string, store: AnnotationStore): Promise<void> {
  const file = storeFile(project);
  await mkdir(path.dirname(file), { recursive: true });
  const temp = `${file}.tmp-${randomUUID()}`;
  await writeFile(temp, `${JSON.stringify(store, null, 2)}\n`, 'utf8');
  await rename(temp, file);
}

function annotationId(): string {
  const stamp = new Date().toISOString().replace(/[:.]/g, '-').slice(0, 19);
  return `ann-${stamp}-${randomUUID().slice(0, 8)}`;
}

export async function createAnnotation(project: string, input: CreateAnnotationInput): Promise<AnnotationItem> {
  const time = finite(input.time, '圈注时间');
  if (time < 0) throw new Error('圈注时间不能为负');
  const frame = finite(input.frame, '圈注帧');
  if (!Number.isInteger(frame) || frame < 0) throw new Error('圈注帧必须是非负整数');
  const id = annotationId();
  const relative = `${IMAGE_DIR}/${id}.png`;
  const image = decodeImage(input.image);
  const item: AnnotationItem = {
    id,
    time,
    frame,
    text: normalizeText(input.text),
    strokes: normalizeStrokes(input.strokes),
    snapshot: relative,
    status: 'open',
    createdAt: new Date().toISOString(),
  };

  const store = await readAnnotations(project);
  await mkdir(imageDir(project), { recursive: true });
  await writeFile(path.join(stateDir(project), relative), image);
  store.items.push(item);
  try {
    await writeAnnotations(project, store);
  } catch (error) {
    await rm(path.join(stateDir(project), relative), { force: true });
    throw error;
  }
  return item;
}

export async function updateAnnotation(
  project: string,
  id: string,
  patch: { status?: AnnotationStatus; text?: string },
): Promise<AnnotationItem> {
  const store = await readAnnotations(project);
  const item = store.items.find((candidate) => candidate.id === id);
  if (!item) throw new Error(`找不到圈注：${id}`);
  if (patch.status !== undefined) {
    item.status = status(patch.status);
    if (item.status === 'open') delete item.resolvedAt;
    else item.resolvedAt = new Date().toISOString();
  }
  if (patch.text !== undefined) item.text = normalizeText(patch.text);
  await writeAnnotations(project, store);
  return item;
}

export async function deleteAnnotation(project: string, id: string): Promise<boolean> {
  const store = await readAnnotations(project);
  const index = store.items.findIndex((candidate) => candidate.id === id);
  if (index < 0) return false;
  const [item] = store.items.splice(index, 1);
  await writeAnnotations(project, store);
  if (item) await rm(path.join(stateDir(project), item.snapshot), { force: true });
  return true;
}

export async function clearResolvedAnnotations(project: string): Promise<number> {
  const store = await readAnnotations(project);
  const removed = store.items.filter((item) => item.status === 'resolved');
  if (!removed.length) return 0;
  store.items = store.items.filter((item) => item.status !== 'resolved');
  await writeAnnotations(project, store);
  await Promise.all(removed.map((item) => rm(path.join(stateDir(project), item.snapshot), { force: true })));
  return removed.length;
}

/** Resolves a snapshot path from the store to a file inside .ticktoon/annotations. */
export function annotationImagePath(project: string, file: string): string | null {
  const name = path.basename(file);
  if (!name.endsWith('.png') || name !== file) return null;
  return path.join(imageDir(project), name);
}
