import type { OpenTask, PrioritySnapshot, TodoFolder, TodoList } from "./model";

export interface ListNode<Item = OpenTask> {
  readonly list: TodoList;
  readonly tasks: readonly Item[];
}

export interface FolderNode<Item = OpenTask> {
  readonly id: number;
  readonly name: string;
  readonly folders: readonly FolderNode<Item>[];
  readonly lists: readonly ListNode<Item>[];
  /** Количество задач вместе с вложенными папками. */
  readonly count: number;
}

/** Папки и их порядок — всё, что нужно, чтобы расположить списки, как в Zenkit To Do. */
export type FolderData = Pick<PrioritySnapshot, "folders" | "folderOrder">;

/** Дерево папок и списков с открытыми задачами, у которых нет приоритета, в порядке списка. */
export function buildTree(data: FolderData & Pick<PrioritySnapshot, "tasks">): FolderNode[] {
  const waiting = Map.groupBy(
    data.tasks.filter((task) => task.priority === null),
    (task) => task.listId,
  );
  return arrangeFolders(data, (listId) =>
    (waiting.get(listId) ?? []).toSorted((a, b) => a.sortOrder - b.sortOrder || (a.shortId < b.shortId ? -1 : 1)),
  );
}

/** Дерево папок и списков в порядке Zenkit To Do; `tasksOf` возвращает задачи списка. */
export function arrangeFolders<Item>(
  { folders, folderOrder }: FolderData,
  tasksOf: (listId: number) => readonly Item[],
): FolderNode<Item>[] {
  const known = new Set(folders.map(({ id }) => id));
  const hasParent = ({ parentId }: TodoFolder) => parentId !== null && known.has(parentId);
  const children = Map.groupBy(folders.filter(hasParent), ({ parentId }) => parentId);
  const visited = new Set<number>();

  function folderNode(folder: TodoFolder): FolderNode<Item> | null {
    visited.add(folder.id);
    const nested = (children.get(folder.id) ?? [])
      .toSorted(bySortOrder)
      // Папка может встретиться второй раз, только если папки вложены друг в друга по кругу.
      .map((child) => (visited.has(child.id) ? null : folderNode(child)))
      .filter((node) => node !== null);
    const lists = folder.lists.toSorted(bySortOrder).map((list) => ({ list, tasks: tasksOf(list.id) }));
    if (!folder.isFolder && lists.length === 0 && !nested.some(hasLists)) {
      return null;
    }
    const count =
      nested.reduce((sum, node) => sum + node.count, 0) + lists.reduce((sum, node) => sum + node.tasks.length, 0);
    return { id: folder.id, name: folder.name, folders: nested, lists, count };
  }

  const place = (folder: TodoFolder) => {
    const index = folderOrder?.indexOf(folder.id) ?? -1;
    return index < 0 ? Infinity : index;
  };
  const byTopOrder = (a: TodoFolder, b: TodoFolder) =>
    // Разность двух бесконечностей — не число.
    (place(a) === place(b) ? 0 : place(a) - place(b)) || compareLikeZenkit(a.name, b.name) || a.id - b.id;

  const ordered = folders.toSorted(byTopOrder);
  const top = ordered.filter((folder) => !hasParent(folder));
  const nodes = new Map(top.map((folder) => [folder.id, folderNode(folder)]));
  // До папок, вложенных по кругу, сверху не дойти, а задачи в них должны быть видны.
  for (const folder of ordered) {
    if (!visited.has(folder.id)) {
      nodes.set(folder.id, folderNode(folder));
    }
  }
  return ordered.map((folder) => nodes.get(folder.id) ?? null).filter((node) => node !== null);
}

/** Как в Zenkit To Do: без учёта регистра, по кодам символов, поэтому латиница идёт раньше кириллицы. */
function compareLikeZenkit(a: string, b: string): number {
  const [left, right] = [a.toLowerCase(), b.toLowerCase()];
  return left === right ? 0 : left < right ? -1 : 1;
}

/** Названия папок от верхней до той, в которой лежит список. Недоступные папки пропущены, как и в дереве. */
export function folderPath(folders: ReadonlyMap<number, TodoFolder>, list: TodoList): string[] {
  const path = new Set<TodoFolder>();
  let folder = folders.get(list.folderId);
  // Папки могут быть вложены друг в друга по кругу.
  while (folder !== undefined && !path.has(folder)) {
    path.add(folder);
    folder = folder.parentId === null ? undefined : folders.get(folder.parentId);
  }
  return [...path].map(({ name }) => name).reverse();
}

const hasLists = (node: FolderNode<unknown>): boolean => node.lists.length > 0 || node.folders.some(hasLists);

function bySortOrder(
  a: { readonly id: number; readonly sortOrder: number | null },
  b: { readonly id: number; readonly sortOrder: number | null },
): number {
  if (a.sortOrder === null || b.sortOrder === null) {
    return Number(a.sortOrder === null) - Number(b.sortOrder === null) || a.id - b.id;
  }
  return a.sortOrder - b.sortOrder || a.id - b.id;
}
