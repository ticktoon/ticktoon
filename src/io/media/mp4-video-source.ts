import { BlobSource, CanvasSink, Input, MP4 } from 'mediabunny';
import { createTempFile, type TempBinaryFile } from './temp-file.js';

/** Mediabunny-backed video decoder with display rotation and bounded canvas reuse. */
export class Mp4VideoSource {
  readonly ready: Promise<void>;
  private localFile: TempBinaryFile | null = null;
  private input: Input | null = null;
  private sink: CanvasSink | null = null;
  private firstTimestamp = 0;
  private durationUs = 0;
  private destroyed = false;

  constructor(source: ReadableStream<Uint8Array<ArrayBuffer>>) {
    this.ready = this.initialize(source);
  }

  async getFrame(timeUs: number): Promise<CanvasImageSource | null> {
    await this.ready;
    if (this.destroyed || timeUs < 0 || timeUs >= this.durationUs || this.sink == null) return null;
    const frame = await this.sink.getCanvas(this.firstTimestamp + timeUs / 1e6);
    if (this.destroyed || frame == null) return null;
    return frame.canvas;
  }

  destroy(): void {
    if (this.destroyed) return;
    this.destroyed = true;
    this.input?.dispose();
    this.input = null;
    this.sink = null;
    const localFile = this.localFile;
    this.localFile = null;
    void localFile?.remove();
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
      this.sink = new CanvasSink(track, { poolSize: 1 });
    } catch (error) {
      await localFile.remove();
      if (!this.destroyed) throw error;
    }
  }
}
