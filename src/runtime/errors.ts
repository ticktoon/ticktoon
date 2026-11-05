import { PROTOCOL_VERSION } from '../protocol.js';

export interface ErrorContext {
  trackId?: string;
  clipId?: string;
  time?: number;
  resourceId?: string;
}

export class TicktoonError extends Error {
  readonly protocolVersion = PROTOCOL_VERSION;
  readonly trackId: string | undefined;
  readonly clipId: string | undefined;
  readonly time: number | undefined;
  readonly resourceId: string | undefined;

  constructor(message: string, context: ErrorContext = {}, options?: ErrorOptions) {
    const location = [
      context.trackId ? `track=${context.trackId}` : '',
      context.clipId ? `clip=${context.clipId}` : '',
      context.time !== undefined ? `t=${context.time}` : '',
      context.resourceId ? `resource=${context.resourceId}` : '',
    ].filter(Boolean).join(', ');
    super(`[ticktoon v${PROTOCOL_VERSION}] ${message}${location ? ` (${location})` : ''}`, options);
    this.name = 'TicktoonError';
    this.trackId = context.trackId;
    this.clipId = context.clipId;
    this.time = context.time;
    this.resourceId = context.resourceId;
  }
}

export function asTicktoonError(error: unknown, message: string, context: ErrorContext = {}): TicktoonError {
  if (error instanceof TicktoonError) return error;
  const detail = error instanceof Error ? error.message : String(error);
  return new TicktoonError(`${message}: ${detail}`, context, { cause: error });
}
