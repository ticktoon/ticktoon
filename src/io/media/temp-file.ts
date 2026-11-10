export type TempFileBackend = 'opfs' | 'memory';
export type TempFileFallbackReason = 'api-missing' | 'unsupported' | 'security-restricted';

export interface TempBinaryFile {
  readonly backend: TempFileBackend;
  readonly fallbackReason: TempFileFallbackReason | null;
  write(data: Uint8Array<ArrayBuffer>, position?: number): Promise<void>;
  writeStream(source: ReadableStream<Uint8Array<ArrayBuffer>>): Promise<void>;
  close(): Promise<void>;
  getBlob(): Promise<Blob>;
  remove(): Promise<void>;
}

const MEMORY_PAGE_SIZE = 1024 * 1024;
const TEMP_FILE_PREFIX = '.ticktoon-';
const ORPHAN_MAX_AGE_MS = 24 * 60 * 60 * 1000;
let opfsFallbackReason: TempFileFallbackReason | null = null;
let orphanCleanupScheduled = false;

/** Fall back only for explicit capability restrictions; quota and unknown I/O errors still fail. */
export async function createTempFile(): Promise<TempBinaryFile> {
  if (opfsFallbackReason != null) return new MemoryTempFile(opfsFallbackReason);
  if (globalThis.navigator?.storage?.getDirectory == null) {
    opfsFallbackReason = 'api-missing';
    return new MemoryTempFile(opfsFallbackReason);
  }
  try {
    return await createOpfsTempFile();
  } catch (error) {
    const reason = classifyOpfsFallback(error);
    if (reason == null) throw error;
    opfsFallbackReason = reason;
    // Failure before any payload is written is safe to fall back.
    return new MemoryTempFile(reason);
  }
}

async function createOpfsTempFile(): Promise<TempBinaryFile> {
  const directory = await navigator.storage.getDirectory();
  scheduleOrphanCleanup(directory);
  const name = `${TEMP_FILE_PREFIX}${crypto.randomUUID()}.tmp`;
  const fileHandle = await directory.getFileHandle(name, { create: true });
  try {
    const writable = await fileHandle.createWritable();
    return new OpfsTempFile(directory, fileHandle, name, writable);
  } catch (error) {
    await directory.removeEntry(name).catch(() => {});
    throw error;
  }
}

function classifyOpfsFallback(error: unknown): TempFileFallbackReason | null {
  if (typeof error !== 'object' || error == null || !('name' in error)) return null;
  const name = String(error.name);
  if (name === 'NotSupportedError') return 'unsupported';
  if (name === 'SecurityError' || name === 'NotAllowedError') return 'security-restricted';
  return null;
}

class OpfsTempFile implements TempBinaryFile {
  readonly backend = 'opfs' as const;
  readonly fallbackReason = null;
  private closePromise: Promise<void> | null = null;
  private removePromise: Promise<void> | null = null;
  private closed = false;
  private removed = false;

  constructor(
    private readonly directory: FileSystemDirectoryHandle,
    private readonly fileHandle: FileSystemFileHandle,
    private readonly name: string,
    private writable: FileSystemWritableFileStream | null,
  ) {}

  async write(data: Uint8Array<ArrayBuffer>, position?: number): Promise<void> {
    const writable = this.getWritable();
    if (position == null) {
      await writable.write(data);
    } else {
      await writable.write({ type: 'write', position, data });
    }
  }

  writeStream(source: ReadableStream<Uint8Array<ArrayBuffer>>): Promise<void> {
    return streamToFile(this, source);
  }

  close(): Promise<void> {
    if (this.removed) return Promise.resolve();
    this.closePromise ??= (async () => {
      if (this.writable == null) return;
      await this.writable.close();
      this.writable = null;
      this.closed = true;
    })();
    return this.closePromise;
  }

  async getBlob(): Promise<Blob> {
    if (this.removed) throw new Error('Temporary file has been removed');
    if (!this.closed) throw new Error('Temporary file must be closed before reading');
    return this.fileHandle.getFile();
  }

  remove(): Promise<void> {
    this.removePromise ??= (async () => {
      this.removed = true;
      const writable = this.writable;
      this.writable = null;
      if (writable != null) {
        await writable.abort().catch(() => {});
      }
      await this.directory.removeEntry(this.name);
    })();
    return this.removePromise;
  }

  private getWritable(): FileSystemWritableFileStream {
    if (this.removed || this.writable == null) {
      throw new Error('Temporary file is unavailable');
    }
    if (this.closePromise != null) throw new Error('Temporary file is closing');
    return this.writable;
  }
}

/** Paged storage preserves positioned writes without one contiguous MP4 ArrayBuffer. */
class MemoryTempFile implements TempBinaryFile {
  readonly backend = 'memory' as const;
  private readonly pages = new Map<number, Uint8Array<ArrayBuffer>>();

  constructor(readonly fallbackReason: TempFileFallbackReason) {}
  private position = 0;
  private size = 0;
  private closed = false;
  private removed = false;

  async write(data: Uint8Array<ArrayBuffer>, position?: number): Promise<void> {
    if (this.closed || this.removed) throw new Error('Temporary memory file is unavailable');
    const start = position ?? this.position;
    if (!Number.isSafeInteger(start) || start < 0) {
      throw new RangeError(`Invalid temporary-file write position: ${start}`);
    }
    let offset = 0;
    while (offset < data.byteLength) {
      const absolute = start + offset;
      const pageIndex = Math.floor(absolute / MEMORY_PAGE_SIZE);
      const pageOffset = absolute % MEMORY_PAGE_SIZE;
      let page = this.pages.get(pageIndex);
      if (page == null) {
        page = new Uint8Array(MEMORY_PAGE_SIZE);
        this.pages.set(pageIndex, page);
      }
      const length = Math.min(data.byteLength - offset, MEMORY_PAGE_SIZE - pageOffset);
      page.set(data.subarray(offset, offset + length), pageOffset);
      offset += length;
    }
    this.position = start + data.byteLength;
    if (data.byteLength > 0) this.size = Math.max(this.size, this.position);
  }

  writeStream(source: ReadableStream<Uint8Array<ArrayBuffer>>): Promise<void> {
    return streamToFile(this, source);
  }

  async close(): Promise<void> {
    if (!this.removed) this.closed = true;
  }

  async getBlob(): Promise<Blob> {
    if (this.removed) throw new Error('Temporary file has been removed');
    if (!this.closed) throw new Error('Temporary file must be closed before reading');
    const parts: BlobPart[] = [];
    const pageCount = Math.ceil(this.size / MEMORY_PAGE_SIZE);
    for (let index = 0; index < pageCount; index += 1) {
      const length = Math.min(MEMORY_PAGE_SIZE, this.size - index * MEMORY_PAGE_SIZE);
      const page = this.pages.get(index);
      if (page == null) {
        parts.push(new Uint8Array(length));
      } else {
        parts.push(length === MEMORY_PAGE_SIZE ? page : page.subarray(0, length));
      }
    }
    return new Blob(parts);
  }

  async remove(): Promise<void> {
    this.removed = true;
    this.pages.clear();
    this.position = 0;
    this.size = 0;
  }
}

async function streamToFile(
  file: TempBinaryFile,
  source: ReadableStream<Uint8Array<ArrayBuffer>>,
): Promise<void> {
  const reader = source.getReader();
  try {
    while (true) {
      const { done, value } = await reader.read();
      if (done) break;
      await file.write(value);
    }
  } finally {
    reader.releaseLock();
  }
}

function scheduleOrphanCleanup(directory: FileSystemDirectoryHandle): void {
  if (orphanCleanupScheduled) return;
  orphanCleanupScheduled = true;
  const clean = () => {
    // Cleanup is best-effort and must never block or fail a real export.
    void cleanupStaleOpfsTempFiles(directory).catch(() => {});
  };
  if (typeof globalThis.requestIdleCallback === 'function') {
    globalThis.requestIdleCallback(clean, { timeout: 60_000 });
  } else {
    globalThis.setTimeout(clean, 0);
  }
}

/** Remove only expired Ticktoon-owned files; fresh files and foreign OPFS entries are untouched. */
export async function cleanupStaleOpfsTempFiles(
  directory: FileSystemDirectoryHandle,
  maxAgeMs = ORPHAN_MAX_AGE_MS,
): Promise<number> {
  if (!Number.isFinite(maxAgeMs) || maxAgeMs < 0) {
    throw new RangeError(`Invalid orphan cleanup age: ${maxAgeMs}`);
  }
  const cutoff = Date.now() - maxAgeMs;
  let removed = 0;
  // TS 5.9 的 DOM lib 还没有 FileSystemDirectoryHandle 的异步迭代声明，运行时是有的。
  const entries = directory as unknown as AsyncIterable<[string, FileSystemFileHandle]>;
  for await (const [name, handle] of entries) {
    if (handle.kind !== 'file' || !name.startsWith(TEMP_FILE_PREFIX)) continue;
    try {
      const file = await handle.getFile();
      if (file.lastModified <= 0 || file.lastModified >= cutoff) continue;
      await directory.removeEntry(name);
      removed += 1;
    } catch {
      // A file may disappear or be locked concurrently; leave it for a later page.
    }
  }
  return removed;
}
