import type { Move, OpenTask } from "./model";

/** Порядок очереди: по значению, при равных — по `shortId`, чтобы он не менялся от загрузки к загрузке. */
export function compareByPriority(
  a: { readonly shortId: string; readonly priority: number },
  b: { readonly shortId: string; readonly priority: number },
): number {
  if (a.priority !== b.priority) {
    return a.priority < b.priority ? -1 : 1;
  }
  return a.shortId < b.shortId ? -1 : a.shortId > b.shortId ? 1 : 0;
}

export function buildQueue(tasks: readonly OpenTask[]): OpenTask[] {
  return tasks
    .filter((task): task is OpenTask & { priority: number } => task.priority !== null)
    .sort(compareByPriority);
}

/** Очередь после перемещения, которое ещё не сохранено. `tasks` — все открытые задачи. */
export function applyMove(queue: readonly OpenTask[], tasks: readonly OpenTask[], move: Move): OpenTask[] {
  const task = tasks.find(({ shortId }) => shortId === move.task);
  if (task === undefined) {
    return [...queue];
  }
  const others = queue.filter(({ shortId }) => shortId !== move.task);
  if (move.kind === "remove") {
    return others;
  }
  const after = others.findIndex(({ shortId }) => shortId === move.after);
  const index = move.after === null ? 0 : after < 0 ? others.length : after + 1;
  return others.toSpliced(index, 0, task);
}
