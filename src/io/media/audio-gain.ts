/** Envelope fields shared by authored and runtime audio events. */
export interface GainShape {
  duration: number;
  volume: number;
  fadeIn?: number;
  fadeOut?: number;
}

/**
 * Linear fade envelope as a pure function of event-local time. Preview and
 * export both use this so an event never sounds different in the two paths.
 */
export function audioGain(data: GainShape, localTime: number): number {
  const duration = data.duration;
  const fadeIn = clampFade(data.fadeIn, duration);
  const fadeOut = clampFade(data.fadeOut, duration);
  let gain = data.volume;
  if (fadeIn > 0 && localTime < fadeIn) {
    gain *= Math.max(0, localTime) / fadeIn;
  }
  if (fadeOut > 0 && localTime > duration - fadeOut) {
    gain *= Math.max(0, (duration - localTime) / fadeOut);
  }
  return gain;
}

function clampFade(value: number | undefined, duration: number): number {
  if (value === undefined || !Number.isFinite(value) || value <= 0) return 0;
  return Math.min(value, duration);
}
