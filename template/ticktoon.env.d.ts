/**
 * The three values ticktoon injects into tick(frame).
 *
 * Declared globally because the runtime calls your tick function directly —
 * there is no import to receive them from.
 */
import type { FilmApi, FilmAudio } from 'ticktoon/film';

declare global {
  /** The film's 2D context, already scaled to the logical width and height. */
  const ctx: CanvasRenderingContext2D;
  /** Frame-derived state: time, size, resources, 3D. */
  const api: FilmApi;
  /** Where the film puts sound; the engine owns playback and mixing. */
  const audio: FilmAudio;
}

export {};
