import { countClosedByText, reconcile, replay, subtaskClosings, taskClosing } from "./closingTable";
import type { ClosingTable } from "./closingTable";
import { sortLists } from "./listOrder";
import type { DayReport, HistoryEvent, ListSection, SubtaskEntry, Task, TaskEntry, TaskList } from "./model";

export interface DayReportInput {
  readonly date: string;
  readonly bounds: { readonly start: number; readonly end: number };
  readonly lists: readonly TaskList[];
  readonly tasks: readonly Task[];
  /** События от начала дня или более ранние до момента загрузки. */
  readonly events: readonly HistoryEvent[];
  readonly loadedAt: number;
  readonly failedLists: readonly string[];
}

export function buildDayReport(input: DayReportInput): DayReport {
  const { date, bounds, tasks, loadedAt, failedLists } = input;
  const table = reconcile(replay(input.events), tasks);

  const lists: ListSection[] = [];
  for (const list of sortLists(input.lists)) {
    const entries = tasks
      .filter((task) => task.listId === list.id)
      .map((task) => taskEntry(task, table, bounds))
      .filter((entry) => entry.closedAt !== null || entry.subtasks.length > 0)
      .sort((a, b) => firstClosing(a) - firstClosing(b));
    if (entries.length > 0) {
      lists.push({ listId: list.id, shortId: list.shortId, name: list.name, tasks: entries });
    }
  }

  const entries = lists.flatMap((list) => list.tasks);
  return {
    date,
    lists,
    closedTaskCount: entries.filter((entry) => entry.closedAt !== null).length,
    closedSubtaskCount: entries.reduce((sum, entry) => sum + entry.subtasks.length, 0),
    loadedAt,
    failedLists,
  };
}

function taskEntry(task: Task, table: ClosingTable, { start, end }: DayReportInput["bounds"]): TaskEntry {
  const inDay = (time: number) => time >= start && time < end;

  const subtasks: SubtaskEntry[] = [];
  for (const checklist of task.checklists) {
    for (const text of countClosedByText(checklist.subtasks).keys()) {
      for (const closedAt of subtaskClosings(table, task.shortId, checklist.uuid, text)) {
        if (inDay(closedAt)) {
          subtasks.push({ text, closedAt });
        }
      }
    }
  }
  subtasks.sort((a, b) => a.closedAt - b.closedAt);

  const closedAt = taskClosing(table, task.shortId);
  return {
    shortId: task.shortId,
    title: task.title,
    closed: task.closed,
    closedAt: closedAt !== null && inDay(closedAt) ? closedAt : null,
    subtasks,
  };
}

function firstClosing(entry: TaskEntry): number {
  return Math.min(entry.closedAt ?? Infinity, entry.subtasks[0]?.closedAt ?? Infinity);
}
