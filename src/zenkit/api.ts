import { PRIORITY_FIELD_NAME } from "../priorities/model";
import type { ListFields, TodoFolder } from "../priorities/model";
import type { HistoryEvent, Task } from "../report/model";
import { ZenkitError } from "./errors";
import type { Http } from "./http";
import { parseFeedPage, parseFolders, parseListFields, parseStage, parseTasks, parseTodoFolders } from "./parse";
import type { Folder } from "./parse";

/** Проверено, что Zenkit не урезает страницы такого размера, поэтому неполная страница — последняя. */
const TASKS_PAGE = 250;
const FEED_FIRST_PAGE = 20;
const FEED_NEXT_PAGE = 200;
const FEED_HISTORY_PAGE = 500;
/** Задач во всех списках около 1300, поэтому обычно хватает одной страницы. */
const ALL_ENTRIES_PAGE = 10_000;

export interface PriorityValue {
  readonly listId: number;
  readonly shortId: string;
  /** `uuid` поля приоритета в списке задачи. */
  readonly field: string;
  readonly value: number | null;
}

export interface Api {
  checkKey(): Promise<void>;
  folders(): Promise<Folder[]>;
  /** Текущие задачи списка. */
  tasks(listId: number): Promise<Task[]>;
  /** События папки не раньше `since`. */
  eventsSince(folderId: number, since: number): Promise<HistoryEvent[]>;
  /** Вся история папки. */
  allEvents(folderId: number): Promise<HistoryEvent[]>;
}

/** Запросы экрана приоритетов: specs/002-cross-list-priority/contracts/zenkit-api.md. */
export interface PriorityApi {
  /** Личный порядок папок верхнего уровня. Заодно проверяет ключ. */
  folderOrder(): Promise<number[] | null>;
  todoFolders(): Promise<TodoFolder[]>;
  listFields(listId: number): Promise<Omit<ListFields, "loadedAt">>;
  /** Неразобранные задачи всех перечисленных списков: чтобы их разобрать, нужны поля списков. */
  allEntries(listIds: readonly number[]): Promise<unknown[]>;
  /** То же для одного списка: на случай, если прочитать задачи одним запросом не удалось. */
  entries(listId: number): Promise<unknown[]>;
  setPriority(target: PriorityValue): Promise<void>;
  /** Добавляет в список поле приоритета и возвращает поля списка. */
  addPriorityField(listId: number, uuid: string): Promise<Omit<ListFields, "loadedAt">>;
}

export function createApi(http: Http): Api & PriorityApi {
  /** Неразобранные задачи списка со всех страниц. */
  async function rawTasks(listId: number): Promise<unknown[]> {
    const tasks: unknown[] = [];
    for (;;) {
      const page = await http.post(`/lists/${listId}/entries/filter`, {
        filter: {},
        limit: TASKS_PAGE,
        skip: tasks.length,
        allowDeprecated: false,
      });
      if (!Array.isArray(page)) {
        throw new ZenkitError("unexpected", "Неожиданный ответ Zenkit: задачи не являются массивом");
      }
      tasks.push(...page);
      if (page.length < TASKS_PAGE) {
        return tasks;
      }
    }
  }

  async function feed(folderId: number, since: number, firstPage: number, nextPage: number): Promise<HistoryEvent[]> {
    // Если во время загрузки появится новое событие, страницы сдвинутся и часть событий придёт дважды.
    const events = new Map<number, HistoryEvent>();
    for (let skip = 0, limit = firstPage; ; limit = nextPage) {
      const page = parseFeedPage(await http.get(`/workspaces/${folderId}/activities?limit=${limit}&skip=${skip}`));
      for (const event of page.events) {
        if (event.at >= since) {
          events.set(event.id, event);
        }
      }
      if (!page.hasMore || page.oldestAt === null || page.oldestAt < since) {
        return [...events.values()];
      }
      skip += page.received;
    }
  }

  return {
    checkKey: () => http.checkKey(),
    folders: async () => parseFolders(await http.get("/users/me/workspacesWithLists")),
    async tasks(listId) {
      const [elements, raw] = await Promise.all([http.get(`/lists/${listId}/elements`), rawTasks(listId)]);
      const tasks = parseTasks(raw, parseStage(elements));
      // Как и в ленте, при сдвиге страниц одна задача может прийти дважды.
      return [...new Map(tasks.map((task) => [task.shortId, task])).values()];
    },
    eventsSince: (folderId, since) => feed(folderId, since, FEED_FIRST_PAGE, FEED_NEXT_PAGE),
    allEvents: (folderId) => feed(folderId, -Infinity, FEED_HISTORY_PAGE, FEED_HISTORY_PAGE),

    folderOrder: () => http.folderOrder(),
    todoFolders: async () => parseTodoFolders(await http.get("/users/me/workspacesWithLists")),
    listFields: async (listId) => parseListFields(await http.get(`/lists/${listId}/elements`)),
    async allEntries(listIds) {
      const entries = new Map<unknown, unknown>();
      if (listIds.length === 0) {
        return [];
      }
      const sources = listIds.map((listId) => ({ listId, filter: {} }));
      for (let skip = 0; ; ) {
        const page = await http.post("/users/me/entries", { sources, skip, limit: ALL_ENTRIES_PAGE });
        const { listEntries, thereAreMoreResults } = entriesPage(page);
        for (const entry of listEntries) {
          entries.set(entryKey(entry), entry);
        }
        if (!thereAreMoreResults || listEntries.length === 0) {
          return [...entries.values()];
        }
        skip += listEntries.length;
      }
    },
    entries: async (listId) => [...new Map((await rawTasks(listId)).map((entry) => [entryKey(entry), entry])).values()],
    async setPriority({ listId, shortId, field, value }) {
      const key = `${field}_number`;
      const reply = await http.put(`/lists/${listId}/entries/${shortId}`, { [key]: value });
      if ((reply as Record<string, unknown> | null)?.[key] !== value) {
        throw new ZenkitError("unexpected", "Неожиданный ответ Zenkit: записано другое значение приоритета");
      }
    },
    async addPriorityField(listId, uuid) {
      const field = { uuid, name: PRIORITY_FIELD_NAME, elementcategory: 2, elementData: {} };
      return parseListFields(await http.post(`/lists/${listId}/elements`, [field]));
    },
  };
}

/** Если во время загрузки порядок задач изменился, одна задача может прийти на двух страницах. */
const entryKey = (entry: unknown): unknown => (entry as { shortId?: unknown } | null)?.shortId ?? entry;

function entriesPage(raw: unknown): { listEntries: unknown[]; thereAreMoreResults: boolean } {
  const page = raw as { listEntries?: unknown; thereAreMoreResults?: unknown } | null;
  if (!Array.isArray(page?.listEntries) || typeof page.thereAreMoreResults !== "boolean") {
    throw new ZenkitError("unexpected", "Неожиданный ответ Zenkit: нет задач всех списков");
  }
  return { listEntries: page.listEntries, thereAreMoreResults: page.thereAreMoreResults };
}
