import type { Api } from "../zenkit/api";
import { loadAll, loadSince } from "./load";
import type { Snapshot } from "./load";

const MAX_AGE_MS = 5 * 60_000;

/** Загрузка за больший период считается долгой: она может не уложиться в минутный лимит запросов Zenkit. */
const LONG_PERIOD_MS = 31 * 86_400_000;

/** С какого момента загружена вся история. */
const ALL = -Infinity;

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

/** Через что загружать: `history` — для всей истории и других долгих загрузок, у него ниже приоритет. */
export interface CacheApis {
  readonly day: Api;
  readonly history: Api;
}

interface Loading {
  readonly from: number;
  readonly startedAt: number;
  readonly promise: Promise<Snapshot>;
}

/** Хранит полные данные в памяти 5 минут от начала загрузки. `clock` возвращает текущее время. */
export function createCache(apis: CacheApis, clock: () => number): Cache {
  let snapshots: Snapshot[] = [];
  let running: Loading[] = [];

  const isFresh = (loadedAt: number): boolean => {
    const age = clock() - loadedAt;
    return age >= 0 && age < MAX_AGE_MS;
  };
  /** В данных, загруженных до полуночи, может не быть последних закрытий кончившегося дня. */
  const isFreshToday = (loadedAt: number): boolean =>
    isFresh(loadedAt) && loadedAt >= new Date(clock()).setHours(0, 0, 0, 0);
  const isLong = (from: number): boolean => clock() - from > LONG_PERIOD_MS;
  const periodStart = (snapshot: Snapshot): number => snapshot.since ?? ALL;

  function load(from: number): Promise<Snapshot> {
    const startedAt = clock();
    const api = isLong(from) ? apis.history : apis.day;
    // `clear()` заменяет `running`, и по этому признаку устаревшая загрузка узнаёт, что её не ждут.
    const own = running;
    const promise = (from === ALL ? loadAll(api, startedAt) : loadSince(api, from, startedAt))
      .then((snapshot) => {
        if (own === running && snapshot.failedLists.length === 0) {
          snapshots = [...snapshots.filter((other) => isFresh(other.loadedAt)), snapshot];
        }
        return snapshot;
      })
      .finally(() => {
        own.splice(own.indexOf(loading), 1);
      });
    const loading: Loading = { from, startedAt, promise };
    own.push(loading);
    return promise;
  }

  return {
    async since(start, loadFrom = start) {
      const suitable = snapshots
        .filter((snapshot) => periodStart(snapshot) <= start && isFreshToday(snapshot.loadedAt))
        // Более ранняя, но долгая загрузка могла закончиться позже: показать её — вернуться назад.
        .toReversed()
        .sort((a, b) => b.loadedAt - a.loadedAt);
      const awaited = running.findLast(
        ({ from, startedAt }) =>
          from <= start &&
          isFreshToday(startedAt) &&
          // Короткая загрузка закончится раньше долгой, а две долгие вместе — позже, чем одна.
          (!isLong(from) || isLong(loadFrom)),
      );
      return suitable[0] ?? awaited?.promise ?? load(loadFrom);
    },
    async all() {
      const loaded = snapshots.findLast((snapshot) => snapshot.since === null && isFresh(snapshot.loadedAt));
      const awaited = running.find(({ from, startedAt }) => from === ALL && isFresh(startedAt));
      return loaded ?? awaited?.promise ?? load(ALL);
    },
    clear() {
      snapshots = [];
      running = [];
    },
  };
}
