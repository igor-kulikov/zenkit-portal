import type { Api } from "../zenkit/api";
import { loadAll, loadSince } from "./load";
import type { Snapshot } from "./load";

const MAX_AGE_MS = 5 * 60_000;

/**
 * Загрузка за больший период считается долгой. За 93 дня нужно около 64 запросов (research.md, «Проверка
 * готового портала»), и они укладываются в минутный лимит Zenkit с запасом для отчёта за сегодня.
 */
const LONG_PERIOD_MS = 93 * 86_400_000;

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
  /** Забывает данные и прерывает загрузки, которые уже идут: их запросы задержали бы новые. */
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

/** Загрузки от одного `clear()` до другого и клиенты, запросы которых он прерывает. */
interface Generation {
  readonly abort: AbortController;
  readonly apis: CacheApis;
  readonly running: Loading[];
}

/**
 * Хранит полные данные в памяти 5 минут от начала загрузки. `createApis` создаёт клиентов, запросы которых
 * прерывает переданный сигнал, `clock` возвращает текущее время.
 */
export function createCache(createApis: (signal: AbortSignal) => CacheApis, clock: () => number): Cache {
  let snapshots: Snapshot[] = [];
  let current = newGeneration();

  function newGeneration(): Generation {
    const abort = new AbortController();
    return { abort, apis: createApis(abort.signal), running: [] };
  }

  const isFresh = (loadedAt: number): boolean => {
    const age = clock() - loadedAt;
    return age >= 0 && age < MAX_AGE_MS;
  };
  /** В данных, загруженных до полуночи, может не быть последних закрытий кончившегося дня. */
  const isToday = (loadedAt: number): boolean => loadedAt >= new Date(clock()).setHours(0, 0, 0, 0);
  const isFreshToday = (loadedAt: number): boolean => isFresh(loadedAt) && isToday(loadedAt);
  const isLong = (from: number): boolean => clock() - from > LONG_PERIOD_MS;
  const periodStart = (snapshot: Snapshot): number => snapshot.since ?? ALL;

  function load(from: number): Promise<Snapshot> {
    const startedAt = clock();
    // `clear()` заменяет `current`, и по этому признаку устаревшая загрузка узнаёт, что её не ждут.
    const own = current;
    const api = isLong(from) ? own.apis.history : own.apis.day;
    const promise = (from === ALL ? loadAll(api, startedAt) : loadSince(api, from, startedAt))
      .then((snapshot) => {
        if (own === current && snapshot.failedLists.length === 0) {
          snapshots = [...snapshots.filter((other) => isFresh(other.loadedAt)), snapshot];
        }
        return snapshot;
      })
      .finally(() => {
        own.running.splice(own.running.indexOf(loading), 1);
      });
    const loading: Loading = { from, startedAt, promise };
    own.running.push(loading);
    return promise;
  }

  return {
    async since(start, loadFrom = start) {
      const suitable = snapshots
        .filter((snapshot) => periodStart(snapshot) <= start && isFreshToday(snapshot.loadedAt))
        // Более ранняя, но долгая загрузка могла закончиться позже: показать её — вернуться назад.
        .toReversed()
        .sort((a, b) => b.loadedAt - a.loadedAt);
      const awaited = current.running.findLast(
        ({ from, startedAt }) =>
          from <= start &&
          // Короткая загрузка закончится раньше долгой, а две долгие вместе — позже, чем одна. Поэтому долгую
          // ждут, даже если она идёт больше 5 минут.
          (isLong(from) ? isLong(loadFrom) && isToday(startedAt) : isFreshToday(startedAt)),
      );
      return suitable[0] ?? awaited?.promise ?? load(loadFrom);
    },
    async all() {
      const loaded = snapshots.findLast((snapshot) => snapshot.since === null && isFresh(snapshot.loadedAt));
      const awaited = current.running.find(({ from }) => from === ALL);
      return loaded ?? awaited?.promise ?? load(ALL);
    },
    clear() {
      const { abort } = current;
      snapshots = [];
      current = newGeneration();
      abort.abort();
    },
  };
}
