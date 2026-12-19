/**
 * Minimal Chrome DevTools Protocol client for the host browser.
 *
 * The engine already ships `FrameCaptureSession` inside the page; this client
 * only carries the "set the time, ask the page to hand back a frame" messages.
 * No Playwright: the host needs navigation, evaluation and waits, nothing else.
 *
 * Uses the built-in WebSocket when available and falls back to `ws` on older
 * supported Node versions (18.18+).
 */

export interface CdpTargetInfo {
  id: string;
  type: string;
  url: string;
  title: string;
  webSocketDebuggerUrl?: string;
}

interface WebSocketLike {
  addEventListener(type: string, listener: (event: any) => void): void;
  send(data: string): void;
  close(): void;
}

type WebSocketCtor = new (url: string) => WebSocketLike;

interface Pending {
  resolve: (value: any) => void;
  reject: (error: Error) => void;
  timer: ReturnType<typeof setTimeout>;
  method: string;
}

interface Waiter {
  resolve: (value: any) => void;
  timer: ReturnType<typeof setTimeout>;
}

async function webSocketCtor(): Promise<WebSocketCtor> {
  const ctor = (globalThis as { WebSocket?: unknown }).WebSocket;
  if (typeof ctor === 'function') return ctor as WebSocketCtor;
  try {
    const module = await import('ws');
    const fallback = (module as { default?: unknown }).default ?? module;
    if (typeof fallback === 'function') return fallback as WebSocketCtor;
  } catch {
    // Report one actionable error below instead of leaking a module-not-found stack.
  }
  throw new Error('当前 Node 没有内置 WebSocket，且 ws 不可用；请运行 npm install 后重试');
}

export interface EvaluateOptions {
  timeout?: number;
  awaitPromise?: boolean;
  returnByValue?: boolean;
}

/** One CDP socket: request/response by id, plus typed event listeners. */
export class CdpConnection {
  private readonly ws: WebSocketLike;
  private sequence = 0;
  private readonly pending = new Map<number, Pending>();
  private readonly listeners = new Map<string, Array<(params: any) => void>>();
  private readonly waiters = new Map<string, Waiter[]>();
  private closed = false;

  private constructor(ws: WebSocketLike) {
    this.ws = ws;
    ws.addEventListener('message', (event: any) => this.onMessage(event?.data));
    ws.addEventListener('close', () => this.failAll(new Error('CDP 连接已关闭')));
    ws.addEventListener('error', () => this.failAll(new Error('CDP 连接出错')));
  }

  static async open(url: string, timeout = 10000): Promise<CdpConnection> {
    const Ctor = await webSocketCtor();
    let ws: WebSocketLike;
    try {
      ws = new Ctor(url);
    } catch (error) {
      return Promise.reject(error instanceof Error ? error : new Error(String(error)));
    }
    return new Promise<CdpConnection>((resolve, reject) => {
      const timer = setTimeout(() => reject(new Error('连接 CDP target 超时')), timeout);
      ws.addEventListener('open', () => {
        clearTimeout(timer);
        resolve(new CdpConnection(ws));
      });
      ws.addEventListener('error', () => {
        clearTimeout(timer);
        reject(new Error('连接 CDP target 失败'));
      });
    });
  }

  private onMessage(raw: unknown): void {
    let message: any;
    try {
      const text = typeof raw === 'string' ? raw : Buffer.from(raw as ArrayBuffer).toString('utf8');
      message = JSON.parse(text);
    } catch {
      return;
    }
    if (message.id != null) {
      const entry = this.pending.get(message.id);
      if (!entry) return;
      this.pending.delete(message.id);
      clearTimeout(entry.timer);
      if (message.error) entry.reject(new Error(`${entry.method}: ${message.error.message}`));
      else entry.resolve(message.result);
      return;
    }
    const method: string | undefined = message.method;
    if (!method) return;
    for (const listener of this.listeners.get(method) ?? []) {
      try {
        listener(message.params ?? {});
      } catch {
        // A throwing listener must not break the CDP read loop.
      }
    }
    const waiters = this.waiters.get(method);
    const waiter = waiters?.shift();
    if (waiter) {
      clearTimeout(waiter.timer);
      waiter.resolve(message.params ?? {});
    }
  }

  send(method: string, params: Record<string, unknown> = {}, timeout = 60000): Promise<any> {
    if (this.closed) return Promise.reject(new Error('CDP 连接已关闭'));
    const id = ++this.sequence;
    return new Promise((resolve, reject) => {
      const timer = setTimeout(() => {
        this.pending.delete(id);
        reject(new Error(`${method} 超时（${Math.round(timeout / 1000)}s）`));
      }, timeout);
      this.pending.set(id, { resolve, reject, timer, method });
      this.ws.send(JSON.stringify({ id, method, params }));
    });
  }

  on(method: string, listener: (params: any) => void): void {
    const list = this.listeners.get(method) ?? [];
    list.push(listener);
    this.listeners.set(method, list);
  }

  wait(method: string, timeout = 30000): Promise<any> {
    if (this.closed) return Promise.reject(new Error('CDP 连接已关闭'));
    return new Promise((resolve, reject) => {
      const waiter: Waiter = { resolve, timer: setTimeout(() => {}, 0) };
      clearTimeout(waiter.timer);
      waiter.timer = setTimeout(() => {
        const list = this.waiters.get(method) ?? [];
        const index = list.indexOf(waiter);
        if (index >= 0) list.splice(index, 1);
        reject(new Error(`等待 ${method} 超时（${Math.round(timeout / 1000)}s）`));
      }, timeout);
      const list = this.waiters.get(method) ?? [];
      list.push(waiter);
      this.waiters.set(method, list);
    });
  }

  /** Runs an expression inside the page and returns its value. */
  async evaluate<T = unknown>(expression: string, options: EvaluateOptions = {}): Promise<T> {
    const response = await this.send('Runtime.evaluate', {
      expression,
      awaitPromise: options.awaitPromise ?? true,
      returnByValue: options.returnByValue ?? true,
      userGesture: true,
    }, options.timeout ?? 120000);
    if (response.exceptionDetails) {
      const detail = response.exceptionDetails.exception?.description
        ?? response.exceptionDetails.exception?.value
        ?? response.exceptionDetails.text
        ?? '页面执行失败';
      throw new Error(String(detail));
    }
    return response.result?.value as T;
  }

  /** Calls a page function with one JSON argument. */
  evaluateWith<T = unknown>(source: string, argument: unknown, options: EvaluateOptions = {}): Promise<T> {
    return this.evaluate<T>(`(${source})(${JSON.stringify(argument)})`, options);
  }

  async waitFor(expression: string, timeout = 60000, interval = 100): Promise<unknown> {
    const started = Date.now();
    for (;;) {
      const value = await this.evaluate(expression, { timeout: 15000 });
      if (value) return value;
      if (Date.now() - started >= timeout) throw new Error(`等待页面条件超时（${Math.round(timeout / 1000)}s）：${expression}`);
      await new Promise((resolve) => setTimeout(resolve, interval));
    }
  }

  async navigate(url: string, timeout = 60000): Promise<void> {
    const loaded = this.wait('Page.loadEventFired', timeout);
    const result = await this.send('Page.navigate', { url }, timeout);
    if (result?.errorText) throw new Error(`导航失败 ${url}: ${result.errorText}`);
    await loaded;
  }

  async reload(timeout = 60000): Promise<void> {
    const loaded = this.wait('Page.loadEventFired', timeout);
    await this.send('Page.reload', { ignoreCache: false }, timeout);
    await loaded;
  }

  private failAll(error: Error): void {
    if (this.closed) return;
    this.closed = true;
    for (const entry of this.pending.values()) {
      clearTimeout(entry.timer);
      entry.reject(error);
    }
    this.pending.clear();
    for (const list of this.waiters.values()) {
      for (const waiter of list) {
        clearTimeout(waiter.timer);
        waiter.resolve(undefined);
      }
    }
    this.waiters.clear();
  }

  close(): void {
    if (this.closed) return;
    this.closed = true;
    try {
      this.ws.close();
    } catch {
      // Already closed.
    }
    for (const entry of this.pending.values()) {
      clearTimeout(entry.timer);
      entry.reject(new Error('CDP 连接已关闭'));
    }
    this.pending.clear();
  }
}

/** Lists page targets on a running browser. */
export async function listTargets(port: number, timeout = 5000): Promise<CdpTargetInfo[]> {
  const response = await fetch(`http://127.0.0.1:${port}/json/list`, { signal: AbortSignal.timeout(timeout) });
  if (!response.ok) throw new Error(`读取 ${port} 的 target 列表失败：HTTP ${response.status}`);
  return await response.json() as CdpTargetInfo[];
}
