import { AUDIO_CHANNEL_COUNT, AUDIO_SAMPLE_RATE } from './audio-source.js';

/** Convert variable-length PCM mixes into fixed 1024-sample planar AudioData chunks. */
export function createAudioMixer(adFrames = 1024) {
  const adDataSize = adFrames * AUDIO_CHANNEL_COUNT;
  let channelBuffer = new Float32Array(adDataSize * 3);
  let putOffset = 0;
  let audioTimestamp = 0;
  const adDuration = (adFrames / AUDIO_SAMPLE_RATE) * 1e6;
  const silence = new Float32Array(adDataSize);

  return (timeUs: number, tracks: Float32Array[][]): AudioData[] => {
    const maxLen = tracks.length === 0
      ? 0
      : Math.max(...tracks.map((track) => track[0]?.length ?? 0));
    ensureCapacity(maxLen * 2);

    for (let frame = 0; frame < maxLen; frame += 1) {
      let left = 0;
      let right = 0;
      for (const track of tracks) {
        const l = track[0]?.[frame] ?? 0;
        const r = track[1]?.[frame] ?? l;
        left += l;
        right += r;
      }
      channelBuffer[putOffset] = left;
      channelBuffer[putOffset + 1] = right;
      putOffset += 2;
    }

    const output: AudioData[] = [];
    const completeChunks = Math.floor(putOffset / adDataSize);
    for (let index = 0; index < completeChunks; index += 1) {
      output.push(makeAudioData(
        channelBuffer.slice(index * adDataSize, (index + 1) * adDataSize),
      ));
    }
    const consumed = completeChunks * adDataSize;
    channelBuffer.set(channelBuffer.subarray(consumed, putOffset), 0);
    putOffset -= consumed;

    while (timeUs - audioTimestamp > adDuration) {
      output.push(makeAudioData(silence));
    }
    return output;
  };

  function makeAudioData(data: Float32Array<ArrayBuffer>): AudioData {
    const result = new AudioData({
      timestamp: audioTimestamp,
      numberOfChannels: AUDIO_CHANNEL_COUNT,
      numberOfFrames: adFrames,
      sampleRate: AUDIO_SAMPLE_RATE,
      format: 'f32',
      data,
    });
    audioTimestamp += adDuration;
    return result;
  }

  function ensureCapacity(extraFloats: number): void {
    const required = putOffset + extraFloats;
    if (required <= channelBuffer.length) return;
    const next = new Float32Array(Math.max(required, channelBuffer.length * 2));
    next.set(channelBuffer.subarray(0, putOffset));
    channelBuffer = next;
  }
}
