import type { HistoryEvent, Task } from "./model";

/** Времена закрытия под одним ключом, по возрастанию. */
type Times = readonly number[];

interface TaskClosings {
  readonly task: Times;
  /** `uuid` чек-листа → текст подзадачи → времена. */
  readonly subtasks: ReadonlyMap<string, ReadonlyMap<string, Times>>;
}

/** Таблица закрытий из data-model.md: `shortId` задачи → времена её закрытий и закрытий её подзадач. */
export type ClosingTable = ReadonlyMap<string, TaskClosings>;

interface MutableClosings {
  task: number[];
  subtasks: Map<string, Map<string, number[]>>;
}

/** Собирает таблицу закрытий по событиям в любом порядке. */
export function replay(events: readonly HistoryEvent[]): ClosingTable {
  const table = new Map<string, MutableClosings>();

  const closingsOf = (shortId: string): MutableClosings =>
    getOrCreate(table, shortId, () => ({ task: [], subtasks: new Map() }));
  const timesOf = (shortId: string, checklistUuid: string, text: string): number[] =>
    getOrCreate(
      getOrCreate(closingsOf(shortId).subtasks, checklistUuid, () => new Map<string, number[]>()),
      text,
      () => [],
    );

  for (const event of [...events].sort((a, b) => a.at - b.at || a.id - b.id)) {
    switch (event.kind) {
      case "TaskClosed":
        insert(closingsOf(event.taskShortId).task, event.at);
        break;
      case "TaskReopened":
        closingsOf(event.taskShortId).task.pop();
        break;
      case "SubtaskClosed":
        insert(timesOf(event.taskShortId, event.checklistUuid, event.text), event.at);
        break;
      case "SubtaskReopened":
      case "SubtaskRemoved":
        timesOf(event.taskShortId, event.checklistUuid, event.text).pop();
        break;
      case "SubtaskRenamed": {
        const latest = timesOf(event.taskShortId, event.checklistUuid, event.fromText).pop();
        if (latest !== undefined) {
          insert(timesOf(event.taskShortId, event.checklistUuid, event.toText), latest);
        }
        break;
      }
      case "TaskMoved": {
        const moved = table.get(event.taskShortId);
        if (moved === undefined) {
          break;
        }
        table.delete(event.taskShortId);
        insert(closingsOf(event.toShortId).task, ...moved.task);
        for (const [checklistUuid, byText] of moved.subtasks) {
          for (const [text, times] of byText) {
            insert(timesOf(event.toShortId, checklistUuid, text), ...times);
          }
        }
        break;
      }
    }
  }
  return table;
}

/**
 * Оставляет в таблице столько самых поздних времён, сколько элементов закрыто сейчас.
 * Удалённые и открытые элементы из неё исчезают.
 */
export function reconcile(table: ClosingTable, tasks: readonly Task[]): ClosingTable {
  const result = new Map<string, TaskClosings>();
  for (const task of tasks) {
    const closings = table.get(task.shortId);
    if (closings === undefined) {
      continue;
    }
    const subtasks = new Map<string, Map<string, Times>>();
    for (const checklist of task.checklists) {
      const kept = new Map<string, Times>();
      for (const [text, closedCount] of countClosedByText(checklist.subtasks)) {
        kept.set(text, latest(closings.subtasks.get(checklist.uuid)?.get(text) ?? [], closedCount));
      }
      subtasks.set(checklist.uuid, kept);
    }
    result.set(task.shortId, { task: latest(closings.task, task.closed ? 1 : 0), subtasks });
  }
  return result;
}

/** Время закрытия задачи в сверенной таблице или `null`, если оно неизвестно. */
export function taskClosing(table: ClosingTable, taskShortId: string): number | null {
  return table.get(taskShortId)?.task.at(-1) ?? null;
}

/** Времена закрытия всех подзадач чек-листа с этим текстом, по возрастанию. */
export function subtaskClosings(
  table: ClosingTable,
  taskShortId: string,
  checklistUuid: string,
  text: string,
): Times {
  return table.get(taskShortId)?.subtasks.get(checklistUuid)?.get(text) ?? [];
}

/** Число закрытых подзадач по текстам; порядок текстов — как в чек-листе. */
export function countClosedByText(
  subtasks: readonly { readonly text: string; readonly closed: boolean }[],
): ReadonlyMap<string, number> {
  const counts = new Map<string, number>();
  for (const { text, closed } of subtasks) {
    if (closed) {
      counts.set(text, (counts.get(text) ?? 0) + 1);
    }
  }
  return counts;
}

function latest(times: Times, count: number): Times {
  return count === 0 ? [] : times.slice(-count);
}

function insert(times: number[], ...added: readonly number[]): void {
  times.push(...added);
  times.sort((a, b) => a - b);
}

function getOrCreate<K, V>(map: Map<K, V>, key: K, create: () => V): V {
  let value = map.get(key);
  if (value === undefined) {
    value = create();
    map.set(key, value);
  }
  return value;
}
