import type { Api } from "../zenkit/api";
import { PRIORITIES } from "../zenkit/scheduler";
import type { Priority } from "../zenkit/scheduler";
import { loadAll, loadSince } from "./load";
import type { Snapshot } from "./load";

const MAX_AGE_MS = 5 * 60_000;

/**
 * Сколько ждать загрузку с приоритетом `history`: из-за лимита запросов она может длиться несколько минут.
 * Более старая, скорее всего, остановилась вместе с уснувшим устройством, и её данные уже устарели.
 */
const MAX_HISTORY_LOADING_MS = 10 * 60_000;

const DAY_MS = 86_400_000;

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

interface Loading {
  readonly from: number;
  readonly startedAt: number;
  readonly priority: Priority;
  readonly abort: AbortController;
  readonly promise: Promise<Snapshot>;
}

/**
 * Хранит полные данные в памяти 5 минут от начала загрузки. `createApi` создаёт клиент для одной загрузки,
 * запросы которого прерывает переданный сигнал, `clock` возвращает текущее время.
 */
export function createCache(
  createApi: (priority: Priority, signal: AbortSignal) => Api,
  clock: () => number,
): Cache {
  let snapshots: Snapshot[] = [];
  let running: Loading[] = [];

  const isYounger = (startedAt: number, limit: number): boolean => {
    const age = clock() - startedAt;
    return age >= 0 && age < limit;
  };
  const isFresh = (loadedAt: number): boolean => isYounger(loadedAt, MAX_AGE_MS);
  /** В данных, загруженных до полуночи, может не быть последних закрытий кончившегося дня. */
  const isToday = (loadedAt: number): boolean => loadedAt >= new Date(clock()).setHours(0, 0, 0, 0);
  const periodStart = (snapshot: Snapshot): number => snapshot.since ?? ALL;

  /** Чем больше период, тем больше запросов: их число измерено в research.md, «Проверка готового портала». */
  function priorityFor(from: number): Priority {
    const days = (clock() - from) / DAY_MS;
    return days <= 31 ? "screen" : days <= 93 ? "months" : "history";
  }

  const isAlive = ({ startedAt, priority }: Loading): boolean =>
    isYounger(startedAt, priority === "history" ? MAX_HISTORY_LOADING_MS : MAX_AGE_MS);

  function load(from: number): Promise<Snapshot> {
    // Остановившаяся загрузка после пробуждения устройства занимала бы очередь перед новой.
    running.filter((other) => !isAlive(other)).forEach((other) => other.abort.abort());

    const startedAt = clock();
    const priority = priorityFor(from);
    const abort = new AbortController();
    const api = createApi(priority, abort.signal);
    const promise = (from === ALL ? loadAll(api, startedAt) : loadSince(api, from, startedAt))
      .then((snapshot) => {
        if (!abort.signal.aborted && snapshot.failedLists.length === 0) {
          snapshots = [...snapshots.filter((other) => isFresh(other.loadedAt)), snapshot];
        }
        return snapshot;
      })
      .finally(() => {
        running = running.filter((other) => other !== loading);
      });
    const loading: Loading = { from, startedAt, priority, abort, promise };
    running.push(loading);
    return promise;
  }

  return {
    async since(start, loadFrom = start) {
      const suitable = snapshots
        .filter(({ loadedAt }) => isFresh(loadedAt) && isToday(loadedAt))
        .filter((snapshot) => periodStart(snapshot) <= start)
        // Более ранняя, но долгая загрузка могла закончиться позже: показать её — вернуться назад.
        .toReversed()
        .sort((a, b) => b.loadedAt - a.loadedAt);
      const own = PRIORITIES.indexOf(priorityFor(loadFrom));
      const awaited = running.findLast(
        (loading) =>
          loading.from <= start &&
          isAlive(loading) &&
          isToday(loading.startedAt) &&
          // Загрузка с более высоким приоритетом закончится раньше, а с тем же — встанет в очередь за идущей.
          PRIORITIES.indexOf(loading.priority) <= own,
      );
      return suitable[0] ?? awaited?.promise ?? load(loadFrom);
    },
    async all() {
      const loaded = snapshots.findLast((snapshot) => snapshot.since === null && isFresh(snapshot.loadedAt));
      const awaited = running.find((loading) => loading.from === ALL && isAlive(loading));
      return loaded ?? awaited?.promise ?? load(ALL);
    },
    clear() {
      snapshots = [];
      const abandoned = running;
      running = [];
      abandoned.forEach(({ abort }) => abort.abort());
    },
  };
}
