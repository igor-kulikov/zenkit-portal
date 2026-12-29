import type { ListFields, PrioritySnapshot, TodoList } from "../priorities/model";
import { compareNames } from "../report/listOrder";
import type { PriorityApi } from "../zenkit/api";
import { ZenkitError } from "../zenkit/errors";
import { groupByList, parsePriorityTasks } from "../zenkit/parse";
import { keyFirst, settle } from "./load";

/** Данные экрана приоритетов. Список, поля или задачи которого прочитать не удалось, попадает в `failedLists`. */
export async function loadPriorities(api: PriorityApi, now: number): Promise<PrioritySnapshot> {
  const [folderOrder, folders] = await keyFirst(api.folderOrder(), api.todoFolders());
  const lists = folders.flatMap((folder) => folder.lists);

  const readFields = async ({ id }: TodoList): Promise<[number, ListFields]> => [
    id,
    { ...(await api.listFields(id)), loadedAt: now },
  ];
  const [{ values, firstError }, entries] = await Promise.all([
    settle(lists, readFields),
    api.allEntries(lists.map(({ id }) => id)),
  ]);
  const byList = groupByList(entries);
  const parsed = await settle(values, async ([listId, fields]) => {
    const tasks = parsePriorityTasks(byList.get(listId) ?? [], fields);
    if (tasks.stale) {
      throw new ZenkitError("unexpected", "Неожиданный ответ Zenkit: задачи не сходятся с полями списка");
    }
    return { listId, fields, tasks };
  });
  if (lists.length > 0 && parsed.values.length === 0) {
    throw firstError ?? parsed.firstError;
  }

  const fields = new Map(parsed.values.map((list) => [list.listId, list.fields]));
  return {
    folders,
    folderOrder,
    lists,
    fields,
    tasks: parsed.values.flatMap(({ tasks }) => tasks.open),
    closedTasks: parsed.values.flatMap(({ tasks }) => tasks.closed),
    failedLists: lists
      .filter(({ id }) => !fields.has(id))
      .map(({ name }) => name)
      .sort(compareNames),
    loadedAt: now,
  };
}
