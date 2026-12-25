import type { Checklist, HistoryEvent, Subtask, Task, TaskList } from "../../src/report/model";

/** Короткие заготовки для тестов правил отчёта. */

export const LIST: TaskList = { id: 10, shortId: "list-a", name: "Список А", folderId: 1 };
export const CHECKLIST = "checklist";

type WithoutCommon<E> = E extends HistoryEvent ? Omit<E, "id" | "at" | "listId" | "taskShortId"> : never;

/** Событие задачи `task`; `id` по умолчанию растёт вместе со временем. */
export function event(
  at: number,
  fields: WithoutCommon<HistoryEvent>,
  common: { id?: number; task?: string; listId?: number } = {},
): HistoryEvent {
  return {
    id: common.id ?? at,
    at,
    listId: common.listId ?? LIST.id,
    taskShortId: common.task ?? "task",
    ...fields,
  } as HistoryEvent;
}

export const taskClosed = { kind: "TaskClosed" } as const;
export const taskReopened = { kind: "TaskReopened" } as const;
export const moved = (toShortId: string, toListShortId = "list-b") =>
  ({ kind: "TaskMoved", toShortId, toListShortId }) as const;
export const closed = (text: string) => ({ kind: "SubtaskClosed", checklistUuid: CHECKLIST, text }) as const;
export const reopened = (text: string) =>
  ({ kind: "SubtaskReopened", checklistUuid: CHECKLIST, text }) as const;
export const removed = (text: string) => ({ kind: "SubtaskRemoved", checklistUuid: CHECKLIST, text }) as const;
export const renamed = (fromText: string, toText: string) =>
  ({ kind: "SubtaskRenamed", checklistUuid: CHECKLIST, fromText, toText }) as const;

/** Подзадачи записываются как `"+ закрытая"` и `"- открытая"`. */
export function task(fields: Partial<Task> = {}, ...subtasks: string[]): Task {
  const items: Subtask[] = subtasks.map((line) => ({ text: line.slice(2), closed: line.startsWith("+") }));
  const checklists: Checklist[] = items.length > 0 ? [{ uuid: CHECKLIST, subtasks: items }] : [];
  return { shortId: "task", listId: LIST.id, title: "Задача", closed: false, checklists, ...fields };
}
