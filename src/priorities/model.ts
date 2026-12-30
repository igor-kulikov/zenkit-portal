/**
 * Данные экрана приоритетов. Смысл полей и правила очереди описаны в
 * specs/002-cross-list-priority/data-model.md. Все моменты времени — миллисекунды UTC.
 */
import type { TaskList } from "../report/model";
import type { Stage } from "../zenkit/parse";

/** По этому названию портал узнаёт поле приоритета и с ним же создаёт новое. */
export const PRIORITY_FIELD_NAME = "Cross-list priority";

export interface ListFields {
  readonly stage: Stage;
  /** `uuid` поля приоритета; `null`, если его нет; `wrong-type`, если с этим названием есть только нечисловые. */
  readonly priority: string | null | "wrong-type";
  /** `uuid` всех полей списка: число в поле, которого здесь нет, означает, что поля изменились. */
  readonly knownFields: ReadonlySet<string>;
  /** `id` всех этапов списка и тех, которые есть только у задач: их уже проверяли, они удалены. */
  readonly knownStages: ReadonlySet<unknown>;
  readonly loadedAt: number;
}

export interface TodoList extends TaskList {
  /** Номер внутри папки. */
  readonly sortOrder: number | null;
}

export interface TodoFolder {
  readonly id: number;
  readonly name: string;
  readonly parentId: number | null;
  /** `false` у контейнера другого вида. */
  readonly isFolder: boolean;
  /** Номер среди соседних папок. */
  readonly sortOrder: number | null;
  readonly lists: readonly TodoList[];
}

export interface OpenTask {
  readonly shortId: string;
  readonly listId: number;
  readonly title: string;
  /** Место задачи в её списке; портал его только читает. */
  readonly sortOrder: number;
  /** Конечное число или `null`. */
  readonly priority: number | null;
  /** Тексты невыполненных подзадач в порядке чек-листов. */
  readonly subtasks: readonly string[];
}

/** Закрытая задача со значением приоритета: на экране её нет, но место за ней сохраняется. */
export interface ClosedTask {
  readonly shortId: string;
  readonly listId: number;
  readonly priority: number;
}

/** Данные, полученные из Zenkit за одну загрузку. */
export interface PrioritySnapshot {
  readonly folders: readonly TodoFolder[];
  /** `id` папок верхнего уровня в личном порядке пользователя. */
  readonly folderOrder: readonly number[] | null;
  /** Все списки To Do, в том числе незагруженные. */
  readonly lists: readonly TodoList[];
  /** Поля загруженных списков по `listId`. Если списка здесь нет, он не загружен. */
  readonly fields: ReadonlyMap<number, ListFields>;
  readonly tasks: readonly OpenTask[];
  readonly closedTasks: readonly ClosedTask[];
  /** Названия незагруженных списков. */
  readonly failedLists: readonly string[];
  /** Когда началась загрузка. */
  readonly loadedAt: number;
}

/** Действие пользователя. `task` и `after` — `shortId` задач. */
export type Move =
  /** Поставить сразу после задачи `after`, `null` — в начало очереди. */
  | { readonly kind: "place"; readonly task: string; readonly after: string | null }
  | { readonly kind: "remove"; readonly task: string };
