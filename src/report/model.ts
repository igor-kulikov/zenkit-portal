/**
 * Данные портала. Смысл полей и правила построения отчёта описаны в
 * specs/001-closed-tasks-report/data-model.md. Все моменты времени — миллисекунды UTC.
 */

export interface TaskList {
  readonly id: number;
  readonly shortId: string;
  readonly name: string;
  readonly folderId: number;
}

export interface Subtask {
  readonly text: string;
  readonly closed: boolean;
}

export interface Checklist {
  readonly uuid: string;
  readonly subtasks: readonly Subtask[];
}

export interface Task {
  readonly shortId: string;
  readonly listId: number;
  readonly title: string;
  readonly closed: boolean;
  readonly checklists: readonly Checklist[];
}

interface EventBase {
  readonly id: number;
  readonly at: number;
  readonly listId: number;
  readonly taskShortId: string;
}

export interface TaskStateEvent extends EventBase {
  readonly kind: "TaskClosed" | "TaskReopened";
}

export interface SubtaskStateEvent extends EventBase {
  readonly kind: "SubtaskClosed" | "SubtaskReopened" | "SubtaskRemoved";
  readonly checklistUuid: string;
  readonly text: string;
}

export interface SubtaskRenamedEvent extends EventBase {
  readonly kind: "SubtaskRenamed";
  readonly checklistUuid: string;
  readonly fromText: string;
  readonly toText: string;
}

export interface TaskMovedEvent extends EventBase {
  readonly kind: "TaskMoved";
  readonly toShortId: string;
  readonly toListShortId: string;
}

export type HistoryEvent = TaskStateEvent | SubtaskStateEvent | SubtaskRenamedEvent | TaskMovedEvent;

export interface SubtaskEntry {
  readonly text: string;
  readonly closedAt: number;
}

export interface TaskEntry {
  readonly shortId: string;
  readonly title: string;
  /** Текущее состояние задачи. */
  readonly closed: boolean;
  /** `null`, если задача в этот день не закрыта и служит заголовком для подзадач. */
  readonly closedAt: number | null;
  readonly subtasks: readonly SubtaskEntry[];
}

export interface ListSection {
  readonly listId: number;
  readonly shortId: string;
  readonly name: string;
  readonly tasks: readonly TaskEntry[];
}

export interface DayReport {
  /** Дата в формате `ГГГГ-ММ-ДД`. */
  readonly date: string;
  readonly lists: readonly ListSection[];
  readonly closedTaskCount: number;
  readonly closedSubtaskCount: number;
  readonly loadedAt: number;
  readonly failedLists: readonly string[];
}

export interface UndatedItem {
  readonly listId: number;
  readonly listShortId: string;
  readonly listName: string;
  readonly taskShortId: string;
  readonly taskTitle: string;
  /** `null`, если речь о самой задаче. */
  readonly subtaskText: string | null;
}
