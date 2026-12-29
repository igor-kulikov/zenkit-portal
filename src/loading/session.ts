import { createApi } from "../zenkit/api";
import { createHttp } from "../zenkit/http";
import type { Priority, Scheduler } from "../zenkit/scheduler";
import { createCache } from "./cache";
import type { Cache } from "./cache";
import { createPriorityStore } from "./priorityStore";
import type { PriorityStore } from "./priorityStore";

/** Всё, что относится к одному ключу. При смене или удалении ключа закрывается целиком. */
export interface Session {
  readonly apiKey: string;
  /** Данные отчёта. */
  readonly cache: Cache;
  /** Данные экрана приоритетов; загружаются отдельно от отчёта. */
  readonly priorities: PriorityStore;
  checkKey(): Promise<void>;
  /** Забывает данные, отменяет запросы с этим ключом и останавливает сохранение. */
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

  const cache = createCache(
    (priority, signal) => apiFor(priority, AbortSignal.any([abort.signal, signal])),
    clock,
  );
  const priorities = createPriorityStore({
    api: apiFor("screen", abort.signal),
    clock,
    createUuid: () => crypto.randomUUID(),
  });
  return {
    apiKey,
    cache,
    priorities,
    checkKey: () => apiFor("screen", abort.signal).checkKey(),
    close() {
      priorities.close();
      abort.abort();
      cache.clear();
    },
  };
}
