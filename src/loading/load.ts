import type { TodoFolder } from "../priorities/model";
import type { FolderData } from "../priorities/tree";
import { compareNames } from "../report/listOrder";
import type { HistoryEvent, Task, TaskList } from "../report/model";
import type { Api } from "../zenkit/api";
import { ZenkitError } from "../zenkit/errors";

/** На сколько часы устройства могут спешить относительно часов Zenkit. */
const CLOCK_DIFFERENCE_MS = 5 * 60_000;

/** Сколько раз перечитывать изменившиеся списки: из-за лимита запросов каждый раз может занять до минуты. */
const MAX_REREADS = 3;

/** Данные, полученные из Zenkit за одну загрузку. */
export interface Snapshot extends FolderData {
  /** Все списки To Do, в том числе незагруженные. */
  readonly lists: readonly TaskList[];
  readonly events: readonly HistoryEvent[];
  readonly tasks: readonly Task[];
  /** Что не загрузилось, для показа пользователю; пусто, если загружено всё. */
  readonly failedLists: readonly string[];
  /** С какого момента загружены события; `null` — вся история и задачи всех списков. */
  readonly since: number | null;
  /** Когда началась загрузка. */
  readonly loadedAt: number;
}

/** Данные для отчёта: события с момента `since` и задачи списков, которых эти события касаются. */
export async function loadSince(api: Api, since: number, now: number): Promise<Snapshot> {
  const [folderOrder, folders] = await loadFolders(api);
  const feeds = await loadFeeds(folders, (folder) => api.eventsSince(folder.id, since));
  const lists = folders.flatMap((folder) => folder.lists);
  const touched = touchedLists(lists, feeds.events);
  const entries = await loadTasks(api, touched);
  return snapshot({ folders, folderOrder, lists, feeds, entries, since, now });
}

/** Данные для элементов без даты: вся история и задачи всех списков. */
export async function loadAll(api: Api, now: number): Promise<Snapshot> {
  const [folderOrder, folders] = await loadFolders(api);
  const lists = folders.flatMap((folder) => folder.lists);
  // Загрузка длится больше минуты, и за это время что-то могут закрыть, открыть, переименовать или перенести.
  // Задача и её история не должны разойтись, иначе закрытая задача выглядела бы закрытой без даты. Поэтому
  // события всегда читаются после задач, а задачи списков, в которых нашлись новые события, — ещё раз,
  // и так, пока новых событий не останется. Список, который меняют без остановки, считается незагруженным.
  let entries = await loadTasks(api, lists);
  let feeds = await loadFeeds(folders, (folder) => api.allEvents(folder.id));
  const since = now - CLOCK_DIFFERENCE_MS;
  let changed = touchedLists(
    lists,
    feeds.events.filter((event) => event.at >= since),
  );
  for (let reads = 0; changed.length > 0 && reads < MAX_REREADS; reads++) {
    entries = replaceTasks(entries, changed, await loadTasks(api, changed));
    const recent = await loadFeeds(folders, (folder) => api.eventsSince(folder.id, since));
    const known = new Set(feeds.events.map((event) => event.id));
    const added = recent.events.filter((event) => !known.has(event.id));
    feeds = {
      events: [...feeds.events, ...added],
      failed: [...new Set([...feeds.failed, ...recent.failed])],
    };
    changed = touchedLists(lists, added);
  }
  entries = { tasks: entries.tasks, failed: [...entries.failed, ...changed] };
  return snapshot({ folders, folderOrder, lists, feeds, entries, since: null, now });
}

/** Заменяет задачи списков `lists` на прочитанные заново. */
function replaceTasks(entries: Entries, lists: readonly TaskList[], updated: Entries): Entries {
  const ids = new Set(lists.map((list) => list.id));
  return {
    tasks: [...entries.tasks.filter((task) => !ids.has(task.listId)), ...updated.tasks],
    failed: [...entries.failed.filter((list) => !ids.has(list.id)), ...updated.failed],
  };
}

interface Feeds {
  readonly events: readonly HistoryEvent[];
  readonly failed: readonly TodoFolder[];
}

interface Entries {
  readonly tasks: readonly Task[];
  readonly failed: readonly TaskList[];
}

const loadFolders = (api: Api) => keyFirst(api.folderOrder(), api.todoFolders());

/**
 * Ждёт проверку ключа и перечень папок. Ошибка ключа важнее: с неверным ключом перечень папок приходит пустым,
 * но без ошибки.
 */
export async function keyFirst<Key, Folders>(key: Promise<Key>, folders: Promise<Folders>): Promise<[Key, Folders]> {
  const [checked, loaded] = await Promise.allSettled([key, folders]);
  if (checked.status === "rejected") {
    throw checked.reason;
  }
  if (loaded.status === "rejected") {
    throw loaded.reason;
  }
  return [checked.value, loaded.value];
}

async function loadFeeds(
  folders: readonly TodoFolder[],
  load: (folder: TodoFolder) => Promise<HistoryEvent[]>,
): Promise<Feeds> {
  const { values, failed, firstError } = await settle(folders, load);
  if (folders.length > 0 && failed.length === folders.length) {
    throw firstError;
  }
  return { events: values.flat(), failed };
}

async function loadTasks(api: Api, lists: readonly TaskList[]): Promise<Entries> {
  const { values, failed } = await settle(lists, (list) => api.tasks(list.id));
  return { tasks: values.flat(), failed };
}

/** Списки, в которых есть события, и списки, в которые перенесли задачи. */
function touchedLists(lists: readonly TaskList[], events: readonly HistoryEvent[]): TaskList[] {
  const ids = new Set(events.map((event) => event.listId));
  const shortIds = new Set(events.flatMap((event) => (event.kind === "TaskMoved" ? [event.toListShortId] : [])));
  return lists.filter((list) => ids.has(list.id) || shortIds.has(list.shortId));
}

function snapshot(parts: {
  folders: readonly TodoFolder[];
  folderOrder: readonly number[] | null;
  lists: readonly TaskList[];
  feeds: Feeds;
  entries: Entries;
  since: number | null;
  now: number;
}): Snapshot {
  const { folders, folderOrder, lists, feeds, entries, since, now } = parts;
  const failedLists = new Set([...feeds.failed.flatMap((folder) => folder.lists), ...entries.failed]);
  // В ленте папки без списков могут быть закрытия задач, которые потом перенесли в другую папку.
  const failedFolders = feeds.failed.filter((folder) => folder.lists.length === 0);
  return {
    folders,
    folderOrder,
    lists,
    events: feeds.events,
    tasks: entries.tasks,
    failedLists: [
      ...[...failedLists].map((list) => list.name).sort(compareNames),
      ...failedFolders.map((folder) => `folder “${folder.name}”`).sort(compareNames),
    ],
    since,
    loadedAt: now,
  };
}

/** Выполняет `load` для всех элементов сразу. Сбои Zenkit собирает, ошибки в коде портала пропускает дальше. */
export async function settle<Item, Value>(
  items: readonly Item[],
  load: (item: Item) => Promise<Value>,
): Promise<{ values: Value[]; failed: Item[]; firstError: ZenkitError | undefined }> {
  const results = await Promise.allSettled(items.map(load));
  const values: Value[] = [];
  const failed: Item[] = [];
  let firstError: ZenkitError | undefined;
  results.forEach((result, index) => {
    if (result.status === "fulfilled") {
      values.push(result.value);
      return;
    }
    if (!(result.reason instanceof ZenkitError)) {
      throw result.reason;
    }
    firstError ??= result.reason;
    failed.push(items[index]!);
  });
  return { values, failed, firstError };
}
