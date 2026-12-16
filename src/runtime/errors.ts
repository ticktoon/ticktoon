import { PROTOCOL_VERSION } from '../protocol.js';

export interface ErrorContext {
  /** Frame number. A film has no sub-parts, so the frame is the only location. */
  frame?: number;
  /** Audio event id, for failures raised by the mixer rather than by tick(). */
  audioEventId?: string;
  time?: number;
  resourceId?: string;
}

export class TicktoonError extends Error {
  readonly protocolVersion = PROTOCOL_VERSION;
  readonly frame: number | undefined;
  readonly audioEventId: string | undefined;
  readonly time: number | undefined;
  readonly resourceId: string | undefined;

  constructor(message: string, context: ErrorContext = {}, options?: ErrorOptions) {
    const location = [
      context.frame !== undefined ? `frame=${context.frame}` : '',
      context.time !== undefined ? `t=${context.time}` : '',
      context.audioEventId ? `audio=${context.audioEventId}` : '',
      context.resourceId ? `resource=${context.resourceId}` : '',
    ].filter(Boolean).join(', ');
    super(`[ticktoon v${PROTOCOL_VERSION}] ${message}${location ? ` (${location})` : ''}`, options);
    this.name = 'TicktoonError';
    this.frame = context.frame;
    this.audioEventId = context.audioEventId;
    this.time = context.time;
    this.resourceId = context.resourceId;
  }
}

export function asTicktoonError(error: unknown, message: string, context: ErrorContext = {}): TicktoonError {
  if (error instanceof TicktoonError) return error;
  const detail = error instanceof Error ? error.message : String(error);
  return new TicktoonError(`${message}: ${detail}`, context, { cause: error });
}
