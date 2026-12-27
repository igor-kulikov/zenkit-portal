import { countClosedByText, reconcile, replay, subtaskClosings, taskClosing } from "./closingTable";
import { sortLists } from "./listOrder";
import type { HistoryEvent, Task, TaskList, UndatedItem } from "./model";

export interface UndatedInput {
  readonly lists: readonly TaskList[];
  /** Текущие задачи всех списков. */
  readonly tasks: readonly Task[];
  /** Вся история. */
  readonly events: readonly HistoryEvent[];
}

/** Закрытые сейчас элементы, о закрытии которых в истории нет записи. */
export function findUndated({ lists, tasks, events }: UndatedInput): UndatedItem[] {
  const table = reconcile(replay(events), tasks);
  const items: UndatedItem[] = [];

  for (const list of sortLists(lists)) {
    for (const task of tasks) {
      if (task.listId !== list.id) {
        continue;
      }
      const add = (subtaskText: string | null) =>
        items.push({
          listId: list.id,
          listShortId: list.shortId,
          listName: list.name,
          taskShortId: task.shortId,
          taskTitle: task.title,
          subtaskText,
        });

      if (task.closed && taskClosing(table, task.shortId) === null) {
        add(null);
      }
      for (const checklist of task.checklists) {
        const undatedLeft = new Map<string, number>();
        for (const [text, closedCount] of countClosedByText(checklist.subtasks)) {
          const dated = subtaskClosings(table, task.shortId, checklist.uuid, text).length;
          undatedLeft.set(text, closedCount - dated);
        }
        for (const { text, closed } of checklist.subtasks) {
          const left = undatedLeft.get(text) ?? 0;
          if (closed && left > 0) {
            undatedLeft.set(text, left - 1);
            add(text);
          }
        }
      }
    }
  }
  return items;
}
