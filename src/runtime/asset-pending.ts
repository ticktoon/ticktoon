import { TicktoonError } from './errors.js';

/**
 * Internal control flow used by synchronous tick(): a resource is not resident
 * yet. The player awaits `ready` and retries the same frame; film author code
 * never sees this as a null value or an awaitable resource.
 */
export class AssetPending extends TicktoonError {
  readonly ready: Promise<void>;

  constructor(resourceId: string, ready: Promise<void>) {
    super(`Resource "${resourceId}" is loading`, { resourceId });
    this.name = 'AssetPending';
    this.ready = ready;
  }
}
