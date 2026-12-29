import type { ListFields, PrioritySnapshot, TodoList } from "../priorities/model";
import { compareNames } from "../report/listOrder";
import type { PriorityApi } from "../zenkit/api";
import { ZenkitError } from "../zenkit/errors";
import { groupByList, parsePriorityTasks } from "../zenkit/parse";
import { keyFirst, settle } from "./load";

/** Проверять поля при каждой загрузке нельзя: это стоило бы по запросу на каждый список. */
const FIELDS_LIFETIME_MS = 60 * 60_000;

/**
 * Данные экрана приоритетов. Список, поля или задачи которого прочитать не удалось, попадает в `failedLists`.
 * `known` — поля списков из прошлой загрузки; когда их нужно прочитать заново, сказано в data-model.md, раздел
 * «ListFields».
 */
export async function loadPriorities(
  api: PriorityApi,
  now: number,
  known: ReadonlyMap<number, ListFields> = new Map(),
): Promise<PrioritySnapshot> {
  const [folderOrder, folders] = await keyFirst(api.folderOrder(), api.todoFolders());
  const lists = folders.flatMap((folder) => folder.lists);

  const readFields = async (listId: number): Promise<ListFields> => ({
    ...(await api.listFields(listId)),
    loadedAt: now,
  });
  const knownFields = (listId: number): ListFields | null => {
    const fields = known.get(listId);
    const isFresh = fields !== undefined && now - fields.loadedAt <= FIELDS_LIFETIME_MS;
    return isFresh && fields.priority !== "wrong-type" ? fields : null;
  };

  const entries = readEntries(api, lists);
  const loadList = async ({ id }: TodoList) => {
    const [fields, raw] = await Promise.all([knownFields(id) ?? readFields(id), entries.then((read) => read(id))]);
    const tasks = parsePriorityTasks(raw, fields);
    if (!tasks.stale) {
      return { id, fields, tasks };
    }
    const updated = await readFields(id);
    const reparsed = parsePriorityTasks(raw, updated);
    if (reparsed.stale) {
      throw new ZenkitError("unexpected", "Неожиданный ответ Zenkit: задачи не сходятся с полями списка");
    }
    return { id, fields: updated, tasks: reparsed };
  };
  // Если не прочитаны задачи всех списков сразу, это сбой всей загрузки, а не отдельных списков.
  const [{ values, firstError }] = await Promise.all([settle(lists, loadList), entries]);
  if (lists.length > 0 && values.length === 0) {
    throw firstError;
  }

  const fields = new Map(values.map((list) => [list.id, list.fields]));
  return {
    folders,
    folderOrder,
    lists,
    fields,
    tasks: values.flatMap(({ tasks }) => tasks.open),
    closedTasks: values.flatMap(({ tasks }) => tasks.closed),
    failedLists: lists
      .filter(({ id }) => !fields.has(id))
      .map(({ name }) => name)
      .sort(compareNames),
    loadedAt: now,
  };
}

/** Читает задачи всех списков одним запросом, а если Zenkit его не принял — по спискам. */
async function readEntries(
  api: PriorityApi,
  lists: readonly TodoList[],
): Promise<(listId: number) => readonly unknown[] | Promise<readonly unknown[]>> {
  try {
    const byList = groupByList(await api.allEntries(lists.map(({ id }) => id)));
    return (listId) => byList.get(listId) ?? [];
  } catch (error) {
    // При перегрузке и без связи запросы по спискам только добавили бы нагрузки.
    if (error instanceof ZenkitError && (error.reason === "rejected" || error.reason === "unexpected")) {
      return api.entries;
    }
    throw error;
  }
}
