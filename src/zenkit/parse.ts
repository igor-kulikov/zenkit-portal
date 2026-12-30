import { PRIORITY_FIELD_NAME } from "../priorities/model";
import type { ClosedTask, ListFields, OpenTask, TodoFolder } from "../priorities/model";
import type { Checklist, HistoryEvent, Task, TaskList } from "../report/model";
import { ZenkitError } from "./errors";

export interface Folder {
  readonly id: number;
  readonly name: string;
  /** Списки To Do, которые не удалены и не в архиве. */
  readonly lists: readonly TaskList[];
}

export interface Stage {
  /** Поле задачи, в котором лежат `id` выбранных этапов. */
  readonly field: string;
  /** Этапы с ролью `done`. */
  readonly doneIds: ReadonlySet<number>;
}

export interface FeedPage {
  readonly events: readonly HistoryEvent[];
  /** Сколько событий было на странице вместе с пропущенными: на это число сдвигается `skip`. */
  readonly received: number;
  /** Время последнего, то есть самого старого события страницы; `null`, если страница пустая. */
  readonly oldestAt: number | null;
  readonly hasMore: boolean;
}

type Json = Readonly<Record<string, unknown>>;

export function parseFolders(raw: unknown): Folder[] {
  return array(raw, "папки").map((item) => {
    const folder = object(item, "папка");
    const id = number(folder, "id");
    const lists = activeLists(folder).map((list) => parseList(list, id));
    return { id, name: string(folder, "name"), lists };
  });
}

/** Папки с данными, которые нужны дереву на экране приоритетов. */
export function parseTodoFolders(raw: unknown): TodoFolder[] {
  return array(raw, "папки").map((item) => {
    const folder = object(item, "папка");
    const id = number(folder, "id");
    return {
      id,
      name: string(folder, "name"),
      parentId: optionalNumber(folder, "parentWorkspaceId"),
      isFolder: string(folder, "resourceType") === "folder",
      sortOrder: optionalNumber(folder, "sortOrder"),
      lists: activeLists(folder).map((list) => ({
        ...parseList(list, id),
        sortOrder: optionalNumber(list, "sortOrder"),
      })),
    };
  });
}

/** Списки To Do, которые не удалены и не в архиве. */
function activeLists(folder: Json): Json[] {
  return array(folder.lists, "lists")
    .map((list) => object(list, "список"))
    .filter((list) => string(list, "resourceType") === "taskList" && required(list, "deprecated_at") === null);
}

const parseList = (list: Json, folderId: number): TaskList => ({
  id: number(list, "id"),
  shortId: string(list, "shortId"),
  name: string(list, "name"),
  folderId,
});

export const parseStage = (raw: unknown): Stage => parseStages(raw).stage;

/** Поле этапа и `id` всех этапов списка. */
function parseStages(raw: unknown): { stage: Stage; knownStages: Set<unknown> } {
  const element = array(raw, "поля списка")
    .map((item) => object(item, "поле списка"))
    .find((item) => item.resourceRole === "stage");
  if (element === undefined) {
    throw unexpected("поле с ролью stage");
  }
  const { predefinedCategories } = object(element.elementData, "elementData");
  const stages = array(predefinedCategories, "predefinedCategories").map((item) => object(item, "этап"));
  const doneIds = stages.filter(({ resourceRole }) => resourceRole === "done").map((category) => number(category, "id"));
  if (doneIds.length === 0) {
    throw unexpected("этап с ролью done");
  }
  return {
    stage: { field: `${string(element, "uuid")}_categories`, doneIds: new Set(doneIds) },
    knownStages: new Set(stages.map(({ id }) => id)),
  };
}

/** Категория числового поля. */
const NUMBER_CATEGORY = 2;

export function parseListFields(raw: unknown): Omit<ListFields, "loadedAt"> {
  const elements = array(raw, "поля списка").map((item) => object(item, "поле списка"));
  const isNumber = (element: Json) => element.elementcategory === NUMBER_CATEGORY;
  const named = elements.filter(({ name }) => typeof name === "string" && name.trim() === PRIORITY_FIELD_NAME);
  // На всех устройствах выбирается одно и то же поле, даже если их несколько.
  const [priority] = named.filter(isNumber).sort((a, b) => number(a, "id") - number(b, "id"));
  return {
    ...parseStages(raw),
    priority: priority !== undefined ? string(priority, "uuid") : named.length > 0 ? "wrong-type" : null,
    knownFields: new Set(elements.map((element) => string(element, "uuid"))),
  };
}

export interface PriorityTasks {
  readonly open: readonly OpenTask[];
  /** Закрытые задачи, у которых есть значение приоритета. */
  readonly closed: readonly ClosedTask[];
  /** Задачи не сходятся с полями списка: поля изменились, их нужно прочитать заново. */
  readonly stale: boolean;
  /** Этапы задач, которых портал не знает: возможно, их добавили после чтения полей. */
  readonly newStages: ReadonlySet<unknown>;
}

const NUMBER_KEY = /^([0-9a-f]{8}(?:-[0-9a-f]{4}){3}-[0-9a-f]{12})_number$/i;

/** Делит неразобранные задачи по спискам: ошибка в одной задаче не должна мешать остальным спискам. */
export function groupByList(raw: unknown): Map<number, unknown[]> {
  return Map.groupBy(array(raw, "задачи"), (item) => number(object(item, "задача"), "listId"));
}

/** Задачи одного списка. */
export function parsePriorityTasks(raw: unknown, fields: Omit<ListFields, "loadedAt">): PriorityTasks {
  const { stage, priority, knownFields, knownStages } = fields;
  const priorityKey = priority === null || priority === "wrong-type" ? null : `${priority}_number`;
  const open: OpenTask[] = [];
  const closed: ClosedTask[] = [];
  const newStages = new Set<unknown>();

  for (const item of array(raw, "задачи")) {
    const task = object(item, "задача");
    if (
      task[stage.field] === undefined ||
      (priorityKey !== null && task[priorityKey] === undefined) ||
      Object.keys(task).some((key) => isUnknownNumber(key, knownFields))
    ) {
      return { open: [], closed: [], stale: true, newStages };
    }
    const shortId = string(task, "shortId");
    const listId = number(task, "listId");
    const value = priorityKey === null ? null : priorityValue(task[priorityKey]);
    const stages = array(task[stage.field], "этапы задачи");
    stages.filter((id) => !knownStages.has(id)).forEach((id) => newStages.add(id));
    if (!stages.some((id) => stage.doneIds.has(id as number))) {
      open.push({
        shortId,
        listId,
        title: string(task, "displayString"),
        sortOrder: numeric(task.sortOrder, "sortOrder"),
        priority: value,
        subtasks: openSubtasks(task),
      });
    } else if (value !== null) {
      closed.push({ shortId, listId, priority: value });
    }
  }
  return { open, closed, stale: false, newStages };
}

/** Без чек-листов задача на экране полезна, поэтому их отсутствие — не ошибка. */
function openSubtasks(task: Json): string[] {
  return array(task.checklists ?? [], "checklists")
    .flatMap((checklist) => parseChecklist(checklist).subtasks)
    .filter(({ closed }) => !closed)
    .map(({ text }) => text);
}

function isUnknownNumber(key: string, knownFields: ReadonlySet<string>): boolean {
  const uuid = NUMBER_KEY.exec(key)?.[1];
  return uuid !== undefined && !knownFields.has(uuid);
}

function priorityValue(value: unknown): number | null {
  if (value !== null && !Number.isFinite(value)) {
    throw unexpected("значение приоритета");
  }
  return value as number | null;
}

export function parseTasks(raw: unknown, stage: Stage): Task[] {
  return array(raw, "задачи").map((item) => {
    const task = object(item, "задача");
    return {
      shortId: string(task, "shortId"),
      listId: number(task, "listId"),
      title: string(task, "displayString"),
      closed: array(task[stage.field], "этапы задачи").some((id) => stage.doneIds.has(id as number)),
      checklists: array(task.checklists, "checklists").map(parseChecklist),
    };
  });
}

function parseChecklist(raw: unknown): Checklist {
  const checklist = object(raw, "чек-лист");
  return {
    uuid: string(checklist, "uuid"),
    subtasks: array(checklist.items, "items").map((item) => {
      const subtask = object(item, "подзадача");
      if (typeof subtask.checked !== "boolean") {
        throw unexpected("checked");
      }
      return { text: string(subtask, "text"), closed: subtask.checked };
    }),
  };
}

export function parseFeedPage(raw: unknown): FeedPage {
  const page = object(raw, "лента");
  if (typeof page.thereAreMoreResults !== "boolean") {
    throw unexpected("thereAreMoreResults");
  }
  const activities = array(page.activities, "activities");
  const last = activities.at(-1);
  return {
    events: activities.map(parseEvent).filter((event) => event !== null),
    received: activities.length,
    oldestAt: last === undefined ? null : time(object(last, "событие"), "created_at"),
    hasMore: page.thereAreMoreResults,
  };
}

/** Возвращает `null` для событий, которые отчёту не нужны или в которых нет нужных полей. */
export function parseEvent(raw: unknown): HistoryEvent | null {
  const event = object(raw, "событие");
  const id = number(event, "id");
  const type = number(event, "type");
  const at = time(event, "created_at");
  const { listId, listEntryShortId: taskShortId, changedData: data } = event;
  if (typeof listId !== "number" || typeof taskShortId !== "string" || !isObject(data)) {
    return null;
  }
  const common = { id, at, listId, taskShortId };

  switch (type) {
    case 2: {
      const from = nested(data, "categories", "valueFromIsDone");
      const to = nested(data, "categories", "valueToIsDone");
      if (from === false && to === true) {
        return { ...common, kind: "TaskClosed" };
      }
      if (from === true && to === false) {
        return { ...common, kind: "TaskReopened" };
      }
      return null;
    }
    case 3: {
      const toShortId = nested(data, "listEntryTo", "shortId");
      const toListShortId = nested(data, "listTo", "shortId");
      return typeof toShortId === "string" && typeof toListShortId === "string"
        ? { ...common, kind: "TaskMoved", toShortId, toListShortId }
        : null;
    }
    case 33: {
      const checklistUuid = nested(data, "checklist", "uuid");
      const fromText = nested(data, "from", "text");
      const toText = nested(data, "to", "text");
      return typeof checklistUuid === "string" && typeof fromText === "string" && typeof toText === "string"
        ? { ...common, kind: "SubtaskRenamed", checklistUuid, fromText, toText }
        : null;
    }
    case 34:
    case 35:
    case 36: {
      const checklistUuid = nested(data, "checklist", "uuid");
      const text = nested(data, "checklistItem", "text");
      if (typeof checklistUuid !== "string" || typeof text !== "string") {
        return null;
      }
      const kind = type === 34 ? "SubtaskClosed" : type === 35 ? "SubtaskReopened" : "SubtaskRemoved";
      return { ...common, kind, checklistUuid, text };
    }
    default:
      return null;
  }
}

function nested(data: Json, field: string, subfield: string): unknown {
  const value = data[field];
  return isObject(value) ? value[subfield] : undefined;
}

/** В сообщение попадает только название поля: содержимое ответа — личные данные. */
function unexpected(field: string): ZenkitError {
  return new ZenkitError("unexpected", `Неожиданный ответ Zenkit: нет обязательных данных «${field}»`);
}

function isObject(value: unknown): value is Json {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

function object(value: unknown, name: string): Json {
  if (!isObject(value)) {
    throw unexpected(name);
  }
  return value;
}

function array(value: unknown, name: string): readonly unknown[] {
  if (!Array.isArray(value)) {
    throw unexpected(name);
  }
  return value;
}

function required(source: Json, field: string): unknown {
  const value = source[field];
  if (value === undefined) {
    throw unexpected(field);
  }
  return value;
}

function string(source: Json, field: string): string {
  const value = source[field];
  if (typeof value !== "string") {
    throw unexpected(field);
  }
  return value;
}

function number(source: Json, field: string): number {
  const value = source[field];
  if (typeof value !== "number") {
    throw unexpected(field);
  }
  return value;
}

/** Число, которое Zenkit может прислать и строкой. */
function numeric(value: unknown, field: string): number {
  const result = typeof value === "string" && value.trim() !== "" ? Number(value) : value;
  if (typeof result !== "number" || !Number.isFinite(result)) {
    throw unexpected(field);
  }
  return result;
}

function optionalNumber(source: Json, field: string): number | null {
  const value = source[field] ?? null;
  return value === null ? null : numeric(value, field);
}

function time(source: Json, field: string): number {
  const value = Date.parse(string(source, field));
  if (Number.isNaN(value)) {
    throw unexpected(field);
  }
  return value;
}
