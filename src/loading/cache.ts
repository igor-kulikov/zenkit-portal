import type { Api } from "../zenkit/api";
import { loadAll, loadSince } from "./load";
import type { Snapshot } from "./load";

const MAX_AGE_MS = 5 * 60_000;

/**
 * На сколько раньше нужного дня может начинаться загрузка, которую день ждёт вместо своей. Загрузка
 * за несколько лет или всей истории длится до нескольких минут, и своя закончится раньше.
 */
const MAX_EXTRA_MS = 14 * 86_400_000;

export interface Cache {
  /**
   * Данные для дня, который начинается в `start`: события с этого момента или более раннего.
   * Если их ещё нет, загружаются события с момента `loadFrom`, чтобы хватило и на предыдущие дни.
   */
  since(start: number, loadFrom?: number): Promise<Snapshot>;
  /** Вся история и задачи всех списков. */
  all(): Promise<Snapshot>;
  /** Забывает данные; загрузки, которые уже идут, в кэш не попадут. */
  clear(): void;
}

/** Через что загружать: у отчёта и у всей истории разный приоритет запросов. */
export interface CacheApis {
  readonly day: Api;
  readonly history: Api;
}

/** Хранит полные данные в памяти 5 минут от начала загрузки. `clock` возвращает текущее время. */
export function createCache(apis: CacheApis, clock: () => number): Cache {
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
    async since(start, loadFrom = start) {
      const suitable = [full, recent]
        .filter(isFresh)
        .filter((snapshot) => snapshot.since === null || snapshot.since <= start)
        // Вся история могла начать загружаться раньше, чем данные дня: показать её — вернуться назад.
        .sort((a, b) => b.loadedAt - a.loadedAt);
      // Из загрузок, которые уже идут и охватывают этот день, — начатая последней.
      const running = [...pending].findLast(
        ([from]) => from !== "all" && from <= start && start - from <= MAX_EXTRA_MS,
      )?.[1];
      return suitable[0] ?? running ?? load(loadFrom, () => loadSince(apis.day, loadFrom, clock()));
    },
    async all() {
      return isFresh(full) ? full : load("all", () => loadAll(apis.history, clock()));
    },
    clear() {
      recent = null;
      full = null;
      pending = new Map();
    },
  };
}
