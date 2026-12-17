import { BlobSource, CanvasSink, Input, MP4, type InputVideoTrack, type WrappedCanvas } from 'mediabunny';
import { createTempFile, type TempBinaryFile } from './temp-file.js';

/**
 * Sequential-access tuning.
 *
 * A single-point `getCanvas(t)` call rebuilds a decoder and re-decodes from the
 * preceding keyframe (~87ms/frame for 1080p), whereas advancing an open
 * `canvases()` cursor decodes each packet once (~0.8ms/frame). The cursor only
 * pays off while requests move forward in small steps, so it is armed lazily on
 * the second nearby forward request and dropped on backward or far jumps —
 * those fall back to the original single-point path, which is also what sparse
 * consumers (shot/sheet) hit naturally.
 */
const CURSOR_ARM_WINDOW_US = 2_000_000;
const CURSOR_MAX_ADVANCE_SECONDS = 2.0;
const CURSOR_IDLE_CLOSE_MS = 1000;

interface FrameCursor {
  /** Dedicated sink so closing the cursor releases its two pooled canvases. */
  sink: CanvasSink;
  iterator: AsyncGenerator<WrappedCanvas, void, unknown>;
  /** Frame covering the last accepted target. */
  current: WrappedCanvas;
  /** Lookahead frame, or null once the stream is exhausted. */
  next: WrappedCanvas | null;
}

/** Mediabunny-backed video decoder with display rotation and bounded canvas reuse. */
export class Mp4VideoSource {
  readonly ready: Promise<void>;
  private localFile: TempBinaryFile | null = null;
  private input: Input | null = null;
  private track: InputVideoTrack | null = null;
  private sink: CanvasSink | null = null;
  private cursor: FrameCursor | null = null;
  private lastRequestUs: number | null = null;
  private cursorIdleTimer: ReturnType<typeof setTimeout> | null = null;
  private firstTimestamp = 0;
  private durationUs = 0;
  private destroyed = false;

  constructor(source: ReadableStream<Uint8Array<ArrayBuffer>>) {
    this.ready = this.initialize(source);
  }

  /**
   * Must be called serially per source (VideoFrameCache serializes through its
   * per-decoder queue): the cursor owns one shared decode position.
   */
  async getFrame(timeUs: number): Promise<CanvasImageSource | null> {
    await this.ready;
    if (this.destroyed || timeUs < 0 || timeUs >= this.durationUs || this.sink == null) return null;
    const target = this.firstTimestamp + timeUs / 1e6;

    if (this.cursor) {
      try {
        const framed = await this.serveCursor(target);
        if (framed !== undefined) {
          if (this.destroyed) return null;
          this.lastRequestUs = timeUs;
          this.touchIdleTimer();
          return framed;
        }
      } catch {
        this.closeCursor();
      }
      if (this.destroyed) return null;
    }

    const previous = this.lastRequestUs;
    const sequential = previous !== null
      && timeUs > previous
      && timeUs - previous <= CURSOR_ARM_WINDOW_US;
    if (sequential && await this.openCursor(target)) {
      if (this.destroyed) {
        this.closeCursor();
        return null;
      }
      this.lastRequestUs = timeUs;
      this.touchIdleTimer();
      return this.cursor!.current.canvas;
    }

    this.lastRequestUs = timeUs;
    const frame = await this.sink.getCanvas(target);
    if (this.destroyed || frame == null) return null;
    return frame.canvas;
  }

  destroy(): void {
    if (this.destroyed) return;
    this.destroyed = true;
    this.closeCursor();
    this.track = null;
    this.input?.dispose();
    this.input = null;
    this.sink = null;
    const localFile = this.localFile;
    this.localFile = null;
    void localFile?.remove();
  }

  /**
   * Serves `target` from the open cursor. Returns undefined when the request
   * must fall back to single-point decoding (cursor closed or not usable).
   */
  private async serveCursor(target: number): Promise<CanvasImageSource | null | undefined> {
    const cursor = this.cursor;
    if (!cursor) return undefined;

    const current = cursor.current;
    // The current frame answers this target without decoding anything.
    if (target >= current.timestamp && (cursor.next == null || target < cursor.next.timestamp)) {
      return current.canvas;
    }
    // A cursor cannot rewind.
    if (target < current.timestamp) {
      this.closeCursor();
      return undefined;
    }
    // Far forward jump: decoding the gap would cost more than a fresh seek.
    if (target - current.timestamp > CURSOR_MAX_ADVANCE_SECONDS) {
      this.closeCursor();
      return undefined;
    }

    while (cursor.next != null && cursor.next.timestamp <= target) {
      cursor.current = cursor.next;
      const stepped = await cursor.iterator.next();
      if (this.destroyed || this.cursor !== cursor) return undefined;
      cursor.next = stepped.done ? null : stepped.value;
    }
    return cursor.current.canvas;
  }

  private async openCursor(target: number): Promise<boolean> {
    if (this.destroyed || this.track == null) return false;
    const sink = new CanvasSink(this.track, { poolSize: 2 });
    const iterator = sink.canvases(target);
    try {
      const first = await iterator.next();
      if (first.done) {
        void iterator.return(undefined).catch(() => {});
        return false;
      }
      const second = await iterator.next();
      if (this.destroyed) {
        void iterator.return(undefined).catch(() => {});
        return false;
      }
      this.closeCursor();
      this.cursor = {
        sink,
        iterator,
        current: first.value,
        next: second.done ? null : second.value,
      };
      return true;
    } catch {
      void iterator.return(undefined).catch(() => {});
      return false;
    }
  }

  private touchIdleTimer(): void {
    if (this.cursorIdleTimer != null) clearTimeout(this.cursorIdleTimer);
    this.cursorIdleTimer = setTimeout(() => {
      this.cursorIdleTimer = null;
      this.closeCursor();
    }, CURSOR_IDLE_CLOSE_MS);
  }

  private closeCursor(): void {
    if (this.cursorIdleTimer != null) {
      clearTimeout(this.cursorIdleTimer);
      this.cursorIdleTimer = null;
    }
    const cursor = this.cursor;
    if (!cursor) return;
    this.cursor = null;
    void cursor.iterator.return(undefined).catch(() => {});
  }

  private async initialize(source: ReadableStream<Uint8Array<ArrayBuffer>>): Promise<void> {
    const localFile = await createTempFile();
    if (this.destroyed) {
      await localFile.remove();
      return;
    }
    this.localFile = localFile;
    try {
      await localFile.writeStream(source);
      await localFile.close();
      if (this.destroyed) return;
      const blob = await localFile.getBlob();
      const input = new Input({
        source: new BlobSource(blob),
        formats: [MP4],
      });
      this.input = input;
      const track = await input.getPrimaryVideoTrack();
      if (track == null) throw new Error('MP4 source has no video track');
      if (!await track.canDecode()) throw new Error(`Unsupported MP4 video codec: ${await track.getCodec()}`);
      this.firstTimestamp = Math.max(0, await track.getFirstTimestamp());
      this.durationUs = Math.max(0, (await track.computeDuration() - this.firstTimestamp) * 1e6);
      if (this.destroyed) {
        input.dispose();
        return;
      }
      this.track = track;
      this.sink = new CanvasSink(track, { poolSize: 1 });
    } catch (error) {
      await localFile.remove();
      if (!this.destroyed) throw error;
    }
  }
}
