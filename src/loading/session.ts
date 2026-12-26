import { createApi } from "../zenkit/api";
import { createHttp } from "../zenkit/http";
import type { Priority, Scheduler } from "../zenkit/scheduler";
import { createCache } from "./cache";
import type { Cache } from "./cache";

/** Всё, что относится к одному ключу. При смене или удалении ключа закрывается целиком. */
export interface Session {
  readonly apiKey: string;
  readonly cache: Cache;
  checkKey(): Promise<void>;
  /** Забывает данные и отменяет запросы с этим ключом. */
  close(): void;
}

export interface SessionOptions {
  readonly apiKey: string;
  readonly fetch: typeof globalThis.fetch;
  readonly clock: () => number;
  /** Одна очередь на все ключи: лимит Zenkit от смены ключа не обновляется. */
  readonly scheduler: Scheduler;
}

export function createSession({ apiKey, fetch, clock, scheduler }: SessionOptions): Session {
  const abort = new AbortController();
  const sleep = (ms: number) => new Promise<void>((resolve) => setTimeout(resolve, ms));
  const apiFor = (priority: Priority, signal: AbortSignal) =>
    createApi(createHttp({ apiKey, fetch, sleep, scheduler, priority, signal }));

  const cache = createCache((cleared) => {
    const signal = AbortSignal.any([abort.signal, cleared]);
    return { day: apiFor("screen", signal), history: apiFor("history", signal) };
  }, clock);
  return {
    apiKey,
    cache,
    checkKey: () => apiFor("screen", abort.signal).checkKey(),
    close() {
      abort.abort();
      cache.clear();
    },
  };
}
