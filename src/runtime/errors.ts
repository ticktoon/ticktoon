import { PROTOCOL_VERSION } from '../protocol.js';

export interface ErrorContext {
  sceneId?: string;
  /** Audio event id. Scenes carry no separate clip identity, so audio is the only event kind. */
  audioEventId?: string;
  time?: number;
  resourceId?: string;
}

export class TicktoonError extends Error {
  readonly protocolVersion = PROTOCOL_VERSION;
  readonly sceneId: string | undefined;
  readonly audioEventId: string | undefined;
  readonly time: number | undefined;
  readonly resourceId: string | undefined;

  constructor(message: string, context: ErrorContext = {}, options?: ErrorOptions) {
    const location = [
      context.sceneId ? `scene=${context.sceneId}` : '',
      context.audioEventId ? `audio=${context.audioEventId}` : '',
      context.time !== undefined ? `t=${context.time}` : '',
      context.resourceId ? `resource=${context.resourceId}` : '',
    ].filter(Boolean).join(', ');
    super(`[ticktoon v${PROTOCOL_VERSION}] ${message}${location ? ` (${location})` : ''}`, options);
    this.name = 'TicktoonError';
    this.sceneId = context.sceneId;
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
