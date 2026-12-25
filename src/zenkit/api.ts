import type { HistoryEvent, Task } from "../report/model";
import { ZenkitError } from "./errors";
import type { Http } from "./http";
import { parseFeedPage, parseFolders, parseStage, parseTasks } from "./parse";
import type { Folder } from "./parse";

/** Проверено, что Zenkit не урезает страницы такого размера, поэтому неполная страница — последняя. */
const TASKS_PAGE = 250;
const FEED_FIRST_PAGE = 20;
const FEED_NEXT_PAGE = 200;
const FEED_HISTORY_PAGE = 500;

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

export function createApi(http: Http): Api {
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
  };
}
