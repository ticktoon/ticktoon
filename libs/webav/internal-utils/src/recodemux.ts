import { ArrayBufferTarget, Muxer } from 'mp4-muxer';
import { Log } from './log';
import { workerTimer } from './worker-timer';

type TCleanFn = () => void;

/**
 * 定义 recodemux 函数的配置选项
 */
interface IRecodeMuxOpts {
  /**
   * 视频配置选项，如果为 null 则不处理视频。
   */
  video: {
    width: number;
    height: number;
    expectFPS: number;
    codec: string;
    bitrate: number;
    /**
     * 不安全，随时可能废弃
     */
    __unsafe_hardwareAcceleration__?: HardwareAcceleration;
  } | null;
  /**
   * 音频配置选项，如果为 null 则不处理音频。
   */
  audio: {
    codec: 'opus' | 'aac';
    sampleRate: number;
    channelCount: number;
  } | null;
  /**
   * 预设时长（微秒），用于为普通 MP4 的 moov 预留空间。
   */
  duration?: number;
  metaDataTags?: Record<string, string>;
}

interface VideoSample {
  chunk: EncodedVideoChunk;
  meta?: EncodedVideoChunkMetadata;
}

/**
 * 处理音视频的编码和封装，直接产出 moov 前置的普通 MP4，而非 fMP4。
 * 已知时长时预留索引空间，避免 fastStart=in-memory 额外缓存全部媒体 chunk。
 */
export function recodemux(opts: IRecodeMuxOpts): {
  encodeVideo: (
    frame: VideoFrame,
    options: VideoEncoderEncodeOptions,
    gopId?: number,
  ) => void;
  encodeAudio: (data: AudioData) => void;
  close: TCleanFn;
  flush: () => Promise<void>;
  getBuffer: () => ArrayBuffer;
  getEncodeQueueSize: () => number;
} {
  Log.info('recodemux opts:', opts);
  if (opts.metaDataTags != null) {
    throw Error('metaDataTags is not supported by the ordinary MP4 muxer');
  }

  const target = new ArrayBufferTarget();
  const durationSeconds = Math.max(0, (opts.duration ?? 0) / 1e6);
  const hasExpectedDuration = opts.duration != null && opts.duration >= 0;
  const muxer = new Muxer({
    target,
    ...(opts.video == null ? {} : {
      video: {
        codec: muxerVideoCodec(opts.video.codec),
        width: opts.video.width,
        height: opts.video.height,
        frameRate: opts.video.expectFPS,
      },
    }),
    ...(opts.audio == null ? {} : {
      audio: {
        codec: opts.audio.codec,
        sampleRate: opts.audio.sampleRate,
        numberOfChannels: opts.audio.channelCount,
      },
    }),
    fastStart: hasExpectedDuration ? {
      ...(opts.video == null ? {} : {
        expectedVideoChunks: Math.ceil(durationSeconds * opts.video.expectFPS) + 32,
      }),
      ...(opts.audio == null ? {} : {
        // 按最小 2.5ms Opus frame 预留，AAC 的 1024-sample frame 也覆盖在内。
        expectedAudioChunks: Math.ceil(durationSeconds * opts.audio.sampleRate / 120) + 32,
      }),
    } : 'in-memory',
    firstTimestampBehavior: 'strict',
  });

  let finalized = false;
  const vEncoder = opts.video == null ? null : encodeVideoTrack(opts.video, muxer);
  const aEncoder = opts.audio == null ? null : encodeAudioTrack(opts.audio, muxer);

  return {
    encodeVideo: (vf, encodeOpts) => {
      vEncoder?.encode(vf, encodeOpts);
      vf.close();
    },
    encodeAudio: (ad) => {
      if (aEncoder == null) return;
      try {
        aEncoder.encode(ad);
        ad.close();
      } catch (err) {
        const errMsg = `encode audio chunk error: ${(err as Error).message}, state: ${JSON.stringify(
          {
            qSize: aEncoder.encodeQueueSize,
            state: aEncoder.state,
          },
        )}`;
        Log.error(errMsg);
        throw Error(errMsg);
      }
    },
    getEncodeQueueSize: () =>
      vEncoder?.encodeQueueSize ?? aEncoder?.encodeQueueSize ?? 0,
    flush: async () => {
      if (finalized) return;
      await Promise.all([
        vEncoder?.flush(),
        aEncoder?.state === 'configured' ? aEncoder.flush() : null,
      ]);
      muxer.finalize();
      finalized = true;
    },
    close: () => {
      vEncoder?.close();
      if (aEncoder?.state === 'configured') aEncoder.close();
    },
    getBuffer: () => {
      if (!finalized) throw Error('MP4 muxer must be flushed before reading its buffer');
      return target.buffer;
    },
  };
}

function muxerVideoCodec(codec: string): 'avc' | 'hevc' | 'vp9' | 'av1' {
  if (codec.startsWith('avc1')) return 'avc';
  if (codec.startsWith('hvc1') || codec.startsWith('hev1')) return 'hevc';
  if (codec.startsWith('vp09')) return 'vp9';
  if (codec.startsWith('av01')) return 'av1';
  throw Error(`Unsupported MP4 video codec: ${codec}`);
}

function encodeVideoTrack(
  opts: NonNullable<IRecodeMuxOpts['video']>,
  muxer: Muxer<ArrayBufferTarget>,
) {
  const samplesCache: Record<'encoder0' | 'encoder1', VideoSample[]> = {
    encoder0: [],
    encoder1: [],
  };

  const outputHandler = (
    encId: 'encoder0' | 'encoder1',
    chunk: EncodedVideoChunk,
    meta?: EncodedVideoChunkMetadata,
  ) => {
    const desc = meta?.decoderConfig?.description;
    if (opts.codec.startsWith('avc1') && desc instanceof ArrayBuffer) {
      fixChromeConstraintSetFlagsBug(desc);
    }
    samplesCache[encId].push({ chunk, ...(meta == null ? {} : { meta }) });
  };

  let curEncId: 'encoder0' | 'encoder1' = 'encoder1';
  let lastAddedSampleTime = 0;
  // 双编码器交替消费，保证帧的顺序
  // 小于期望帧间隔帧判定为连续的
  const deltaTime = Math.floor((1000 / opts.expectFPS) * 1e3);
  function checkCache() {
    const nextEncId = curEncId === 'encoder1' ? 'encoder0' : 'encoder1';
    const curCache = samplesCache[curEncId];
    const nextCache = samplesCache[nextEncId];
    // 无数据
    if (curCache.length === 0 && nextCache.length === 0) return;

    const curFirst = curCache[0]?.chunk;
    // 当前队列正在进行中（非关键帧 或 时间连续），继续消费
    if (curFirst != null) {
      if (curFirst.type !== 'key' || curFirst.timestamp - lastAddedSampleTime < deltaTime) {
        const lastTs = addSampleToFile(curCache);
        if (lastTs > lastAddedSampleTime) lastAddedSampleTime = lastTs;
      }
    }

    const nextFirst = nextCache[0]?.chunk;
    // 另一个队列跟已消费的最后一帧是连续的，则需要切换
    if (nextFirst?.type === 'key' && nextFirst.timestamp - lastAddedSampleTime < deltaTime) {
      curEncId = nextEncId;
      checkCache();
      return;
    }

    // 如果时间不连续，但两个队列都有数据，且都是关键帧，消费时间较早的队列
    if (curFirst?.type === 'key' && nextFirst?.type === 'key') {
      if (curFirst.timestamp <= nextFirst.timestamp) {
        const lastTs = addSampleToFile(curCache);
        if (lastTs > lastAddedSampleTime) lastAddedSampleTime = lastTs;
      } else {
        curEncId = nextEncId;
        checkCache();
      }
    }
  }

  function addSampleToFile(chunks: VideoSample[]) {
    let lastTime = -1;
    let i = 0;
    for (; i < chunks.length; i++) {
      const sample = chunks[i]!;
      // 每次消费到下一个关键帧结束，可能需要切换队列
      if (i > 0 && sample.chunk.type === 'key') break;
      muxer.addVideoChunk(sample.chunk, sample.meta);
      lastTime = sample.chunk.timestamp + (sample.chunk.duration ?? 0);
    }
    chunks.splice(0, i);
    return lastTime;
  }

  const stopTimer = workerTimer(checkCache, 15);
  const encoder0 = createVideoEncoder(opts, (chunk, meta) =>
    outputHandler('encoder0', chunk, meta),
  );
  const encoder1 = createVideoEncoder(opts, (chunk, meta) =>
    outputHandler('encoder1', chunk, meta),
  );

  let gopId = 0;
  return {
    get encodeQueueSize() {
      return encoder0.encodeQueueSize + encoder1.encodeQueueSize;
    },
    encode: (vf: VideoFrame, encodeOpts: VideoEncoderEncodeOptions) => {
      try {
        if (encodeOpts.keyFrame) gopId += 1;
        const encoder = gopId % 2 === 0 ? encoder0 : encoder1;
        encoder.encode(vf, encodeOpts);
      } catch (err) {
        const errMsg = `encode video frame error: ${(err as Error).message}, state: ${JSON.stringify(
          {
            ts: vf.timestamp,
            keyFrame: encodeOpts.keyFrame,
            duration: vf.duration,
            gopId,
          },
        )}`;
        Log.error(errMsg);
        throw Error(errMsg);
      }
    },
    flush: async () => {
      await Promise.all([
        encoder0.state === 'configured' ? await encoder0.flush() : null,
        encoder1.state === 'configured' ? await encoder1.flush() : null,
      ]);
      stopTimer();
      // flush 后两个编码器均不再产出，按时间戳排空剩余 GOP。
      drainSamples();
    },
    close: () => {
      stopTimer();
      if (encoder0.state === 'configured') encoder0.close();
      if (encoder1.state === 'configured') encoder1.close();
    },
  };

  function drainSamples() {
    const remaining = [
      ...samplesCache.encoder0.map((sample) => ({ ...sample, encId: 'encoder0' as const })),
      ...samplesCache.encoder1.map((sample) => ({ ...sample, encId: 'encoder1' as const })),
    ].sort((a, b) => a.chunk.timestamp - b.chunk.timestamp);
    for (const sample of remaining) muxer.addVideoChunk(sample.chunk, sample.meta);
    samplesCache.encoder0 = [];
    samplesCache.encoder1 = [];
  }
}

// https://github.com/WebAV-Tech/WebAV/issues/203
function fixChromeConstraintSetFlagsBug(desc: ArrayBuffer) {
  const u8 = new Uint8Array(desc);
  const constraintSetFlag = u8[2] ?? 0;
  // 说明取值错误，忽略该字段避免解码异常
  if (constraintSetFlag.toString(2).slice(-2).includes('1')) {
    u8[2] = 0;
  }
}

function createVideoEncoder(
  videoOpts: NonNullable<IRecodeMuxOpts['video']>,
  outHandler: EncodedVideoChunkOutputCallback,
): VideoEncoder {
  const encoderConf = {
    codec: videoOpts.codec,
    framerate: videoOpts.expectFPS,
    hardwareAcceleration: videoOpts.__unsafe_hardwareAcceleration__,
    bitrate: videoOpts.bitrate,
    width: videoOpts.width,
    height: videoOpts.height,
    // H264 不支持背景透明度
    alpha: 'discard',
    // macos 自带播放器只支持avc
    avc: { format: 'avc' },
  } as const;

  const encoder = new VideoEncoder({
    error: (err) => {
      const errMsg = `VideoEncoder error: ${err.message}, config: ${JSON.stringify(encoderConf)}, state: ${JSON.stringify(
        {
          qSize: encoder.encodeQueueSize,
          state: encoder.state,
        },
      )}`;
      Log.error(errMsg);
      throw Error(errMsg);
    },
    output: outHandler,
  });

  encoder.configure(encoderConf);
  return encoder;
}

function encodeAudioTrack(
  audioOpts: NonNullable<IRecodeMuxOpts['audio']>,
  muxer: Muxer<ArrayBufferTarget>,
): AudioEncoder {
  const encoderConf = {
    codec: audioOpts.codec === 'aac' ? 'mp4a.40.2' : 'opus',
    sampleRate: audioOpts.sampleRate,
    numberOfChannels: audioOpts.channelCount,
    bitrate: 128_000,
  } as const;

  const encoder = new AudioEncoder({
    error: (err) => {
      const errMsg = `AudioEncoder error: ${err.message}, config: ${JSON.stringify(
        encoderConf,
      )}, state: ${JSON.stringify({
        qSize: encoder.encodeQueueSize,
        state: encoder.state,
      })}`;
      Log.error(errMsg);
      throw Error(errMsg);
    },
    output: (chunk, meta) => muxer.addAudioChunk(chunk, meta),
  });
  encoder.configure(encoderConf);

  return encoder;
}
