import type { ClosedTask, OpenTask } from "./model";
import { buildQueue, compareByPriority } from "./queue";

export interface PriorityWrite {
  readonly shortId: string;
  readonly value: number;
}

const STEP = 1000;
/** Меньший шаг пришлось бы скоро раздвигать снова. */
const MIN_STEP = 10;
const MAX = Number.MAX_SAFE_INTEGER;

interface Valued {
  readonly shortId: string;
  readonly priority: number;
}

/**
 * Какие значения и в каком порядке записать, чтобы задача `task` встала сразу после `after` (`null` — в начало).
 * После каждой записи остальные задачи стоят в прежнем порядке. Шаги описаны в data-model.md, раздел
 * «Как вычисляется значение».
 */
export function placementWrites(
  queue: readonly OpenTask[],
  closedTasks: readonly ClosedTask[],
  task: string,
  after: string | null,
): PriorityWrite[] {
  const openTasks = buildQueue(queue) as (OpenTask & Valued)[];
  const current = openTasks.find(({ shortId }) => shortId === task)?.priority;
  const others = openTasks.filter(({ shortId }) => shortId !== task);
  const all: Valued[] = [...others, ...closedTasks.filter(({ shortId }) => shortId !== task)].sort(compareByPriority);

  const isLast = others.at(-1)?.shortId === after || !others.some(({ shortId }) => shortId === after);
  const index = after === null ? 0 : isLast ? all.length : all.findIndex(({ shortId }) => shortId === after) + 1;
  const above = all[index - 1]?.priority;
  const below = all[index]?.priority;

  if (
    current !== undefined &&
    (above === undefined || above < current) &&
    (below === undefined || current < below)
  ) {
    return [];
  }
  const value = freeValue(above, below);
  return value === null ? spread(all, index, task, current) : [{ shortId: task, value }];
}

/** Шаги 2–5: значение, для которого не нужно менять другие задачи; `null`, если такого нет. */
function freeValue(above: number | undefined, below: number | undefined): number | null {
  if (above !== undefined && below !== undefined) {
    const first = Math.max(Math.floor(above) + 1, -MAX);
    const last = Math.min(Math.ceil(below) - 1, MAX);
    return first <= last ? integer(first + Math.floor((last - first) / 2)) : null;
  }
  const value =
    above !== undefined ? Math.ceil(above) + STEP : below !== undefined ? Math.floor(below) - STEP : STEP;
  return Math.abs(value) <= MAX ? integer(value) : null;
}

/** Шаг 6: раздвигает ближайшие задачи, чтобы между ними поместилась перемещаемая. */
function spread(
  all: readonly Valued[],
  index: number,
  task: string,
  current: number | undefined,
): PriorityWrite[] {
  // Окно — задачи с номерами от `from` до `to`, не включая `to`.
  let from = index;
  let to = index;
  let values: number[] | null = null;
  for (let takeBelow = true; values === null; takeBelow = !takeBelow) {
    if (to < all.length && (takeBelow || from === 0)) {
      to++;
    } else {
      from--;
    }
    values = windowValues(all[from - 1]?.priority, all[to]?.priority, to - from + 1);
  }

  const place = index - from;
  const target = values[place]!;
  const changes = all
    .slice(from, to)
    .map(({ shortId, priority }, i) => ({ shortId, priority, value: values[i < place ? i : i + 1]! }));
  // В таком порядке ни одна запись не ставит задачу по другую сторону от соседа.
  return [
    ...changes.filter(({ value, priority }) => value > priority).toReversed(),
    ...changes.filter(({ value, priority }) => value < priority),
    ...(target === current ? [] : [{ shortId: task, value: target }]),
  ].map(({ shortId, value }) => ({ shortId, value }));
}

/** `count` значений строго между границами окна или `null`, если они не помещаются. */
function windowValues(above: number | undefined, below: number | undefined, count: number): number[] | null {
  const first = Math.max(Math.ceil(above ?? 0), -MAX);
  const last = Math.min(Math.floor(below ?? 0), MAX);
  const numbered = (value: (n: number) => number) => Array.from({ length: count }, (_, i) => integer(value(i + 1)));

  if (above !== undefined && below !== undefined) {
    const step = Math.floor((last - first) / (count + 1));
    return step >= MIN_STEP ? numbered((n) => first + step * n) : null;
  }
  if (above !== undefined) {
    return first + STEP * count <= MAX ? numbered((n) => first + STEP * n) : null;
  }
  if (below !== undefined) {
    return last - STEP * count >= -MAX ? numbered((n) => last - STEP * (count + 1 - n)) : null;
  }
  return numbered((n) => STEP * n);
}

/** Убирает отрицательный ноль, который даёт округление. */
const integer = (value: number): number => value + 0;
