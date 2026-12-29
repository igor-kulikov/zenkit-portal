import type { ListFields, PrioritySnapshot, TodoList } from "../priorities/model";
import { compareNames } from "../report/listOrder";
import type { PriorityApi } from "../zenkit/api";
import { ZenkitError } from "../zenkit/errors";
import { parsePriorityTasks } from "../zenkit/parse";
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
  const fields = new Map(values);
  const { open, closed, staleLists } = parsePriorityTasks(entries, fields);
  staleLists.forEach((listId) => fields.delete(listId));
  if (lists.length > 0 && fields.size === 0) {
    throw firstError ?? new ZenkitError("unexpected", "Неожиданный ответ Zenkit: задачи не сходятся с полями списков");
  }

  const isLoaded = ({ listId }: { readonly listId: number }) => fields.has(listId);
  return {
    folders,
    folderOrder,
    lists,
    fields,
    tasks: open.filter(isLoaded),
    closedTasks: closed.filter(isLoaded),
    failedLists: lists
      .filter(({ id }) => !fields.has(id))
      .map(({ name }) => name)
      .sort(compareNames),
    loadedAt: now,
  };
}
