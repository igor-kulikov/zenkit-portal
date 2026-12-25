import type { Api } from "../zenkit/api";
import { loadAll, loadSince } from "./load";
import type { Snapshot } from "./load";

const MAX_AGE_MS = 5 * 60_000;

export interface Cache {
  /** Данные для дня, который начинается в `start`: события с этого момента или более раннего. */
  since(start: number): Promise<Snapshot>;
  /** Вся история и задачи всех списков. */
  all(): Promise<Snapshot>;
  /** Забывает данные; загрузки, которые уже идут, в кэш не попадут. */
  clear(): void;
}

/** Хранит полные данные в памяти 5 минут от начала загрузки. `clock` возвращает текущее время. */
export function createCache(api: Api, clock: () => number): Cache {
  let recent: Snapshot | null = null;
  let full: Snapshot | null = null;
  let pending = new Map<number | "all", Promise<Snapshot>>();

  const isFresh = (snapshot: Snapshot | null): snapshot is Snapshot => {
    const age = snapshot === null ? Infinity : clock() - snapshot.loadedAt;
    return age >= 0 && age < MAX_AGE_MS;
  };

  function store(snapshot: Snapshot): void {
    if (snapshot.failedLists.length > 0) {
      return;
    }
    if (snapshot.since === null) {
      full = snapshot;
    } else if (!isFresh(recent) || recent.since === null || snapshot.since <= recent.since) {
      // Иначе в кэше уже лежат данные за больший период: их загрузка началась одновременно с этой.
      recent = snapshot;
    }
  }

  function load(key: number | "all", start: () => Promise<Snapshot>): Promise<Snapshot> {
    const running = pending.get(key);
    if (running !== undefined) {
      return running;
    }
    // `clear()` заменяет `pending`, и по этому признаку устаревшая загрузка узнаёт, что её не ждут.
    const own = pending;
    const promise = start()
      .then((snapshot) => {
        if (own === pending) {
          store(snapshot);
        }
        return snapshot;
      })
      .finally(() => own.delete(key));
    own.set(key, promise);
    return promise;
  }

  return {
    async since(start) {
      if (isFresh(full)) {
        return full;
      }
      if (isFresh(recent) && recent.since !== null && recent.since <= start) {
        return recent;
      }
      return load(start, () => loadSince(api, start, clock()));
    },
    async all() {
      return isFresh(full) ? full : load("all", () => loadAll(api, clock()));
    },
    clear() {
      recent = null;
      full = null;
      pending = new Map();
    },
  };
}
