import { arrangeFolders } from "../priorities/tree";
import type { FolderData, FolderNode, ListNode } from "../priorities/tree";
import { createBranch, treeActions } from "./branch";
import type { Branch } from "./branch";
import { el, listUrl } from "./dom";

/** Строки одного списка: задачи с подзадачами под ними. */
export interface CompletedList {
  /** Сколько задач закрыто. Может быть меньше, чем строк: задача бывает только заголовком для подзадач. */
  readonly taskCount: number;
  readonly items: readonly HTMLElement[];
}

/**
 * Закрытое по папкам и спискам, как в дереве экрана приоритетов. Папок и списков, где ничего не закрыто, нет.
 * `collapsed` — свёрнутые строки: дерево их запоминает, чтобы следующее показало их так же.
 */
export function completedTree(
  folders: FolderData,
  lists: ReadonlyMap<number, CompletedList>,
  collapsed: Set<string> = new Set(),
): HTMLElement {
  const branches: Branch[] = [];

  function finish(branch: Branch, key: string, name: string, taskCount: number, items: readonly HTMLElement[]) {
    branch.update(name, taskCount === 0 ? null : taskCount, items);
    branch.setOpen(!collapsed.has(key));
    branch.onToggle((open) => (open ? collapsed.delete(key) : collapsed.add(key)));
    branches.push(branch);
    return { element: branch.element, taskCount };
  }

  function listRow({ list }: ListNode<CompletedList>, { taskCount, items }: CompletedList) {
    const link = el("a", { href: listUrl(list.shortId), target: "_blank", rel: "noopener noreferrer" });
    return finish(createBranch("list", link, true), `list-${list.id}`, list.name, taskCount, items);
  }

  function folderRow(folder: FolderNode<CompletedList>): ReturnType<typeof finish> | null {
    const rows = [
      ...folder.folders.map(folderRow),
      ...folder.lists.map((node) => (node.tasks[0] === undefined ? null : listRow(node, node.tasks[0]))),
    ].filter((row) => row !== null);
    if (rows.length === 0) {
      return null;
    }
    const taskCount = rows.reduce((sum, row) => sum + row.taskCount, 0);
    const elements = rows.map((row) => row.element);
    return finish(createBranch("folder", el("span"), true), `folder-${folder.id}`, folder.name, taskCount, elements);
  }

  const rows = arrangeFolders(folders, (listId) => {
    const list = lists.get(listId);
    return list === undefined ? [] : [list];
  }).map((folder) => folderRow(folder)?.element ?? null);
  return el("section", { className: "completed" }, treeActions(() => branches), el("ul", { className: "tree" }, ...rows));
}
