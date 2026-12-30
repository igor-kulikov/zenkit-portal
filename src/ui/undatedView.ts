import type { FolderData } from "../priorities/tree";
import type { UndatedItem } from "../report/model";
import type { ZenkitErrorReason } from "../zenkit/errors";
import { completedTree } from "./completedTree";
import type { CompletedList } from "./completedTree";
import { alertBox, button, el, loadingBox, nameList, screenLink, taskLink } from "./dom";
import type { Navigate } from "./dom";
import { errorText } from "./errorText";
import { subtasksText, tasksText } from "./plurals";

export type UndatedState =
  | { readonly status: "loading" }
  | { readonly status: "ready"; readonly items: readonly UndatedItem[]; readonly folders: FolderData }
  /** Загрузилась только часть: количество и перечень были бы занижены, поэтому их не показывают. */
  | { readonly status: "incomplete"; readonly failedLists: readonly string[] }
  | { readonly status: "error"; readonly reason: ZenkitErrorReason };

export interface UndatedViewOptions {
  readonly state: UndatedState;
  readonly navigate: Navigate;
  readonly onRetry: () => void;
}

export function undatedView({ state, navigate, onRetry }: UndatedViewOptions): HTMLElement {
  return el(
    "section",
    { className: "screen" },
    el("h1", {}, "Completed items without a date"),
    el("p", { className: "note" }, "Zenkit does not store when they were completed"),
    el("nav", { className: "links" }, screenLink("Back to report", { view: "report", date: null }, navigate)),
    ...content(state, onRetry),
  );
}

function content(state: UndatedState, onRetry: () => void): Node[] {
  switch (state.status) {
    case "loading":
      return [loadingBox("This will take 1–2 minutes: Zenkit limits the number of requests")];
    case "error":
      return [alertBox(el("p", {}, errorText(state.reason)), button("Retry", onRetry))];
    case "incomplete":
      return [
        alertBox(
          el("p", {}, "Could not load the full Zenkit history"),
          el("p", {}, "These lists were not loaded:"),
          nameList(state.failedLists),
          button("Retry", onRetry),
        ),
      ];
    case "ready":
      return itemsContent(state.items, state.folders);
  }
}

function itemsContent(items: readonly UndatedItem[], folders: FolderData): Node[] {
  if (items.length === 0) {
    return [el("p", { className: "empty" }, "No items without a date")];
  }
  const taskCount = items.filter((item) => item.subtaskText === null).length;
  const total = `${tasksText(taskCount)} and ${subtasksText(items.length - taskCount)}`;
  const lists = new Map(
    [...Map.groupBy(items, (item) => item.listId)].map(([listId, listed]) => [listId, listItems(listed)]),
  );
  return [el("p", { className: "total" }, total), completedTree(folders, lists)];
}

const listItems = (items: readonly UndatedItem[]): CompletedList => ({
  taskCount: items.filter((item) => item.subtaskText === null).length,
  items: [...Map.groupBy(items, (item) => item.taskShortId).values()].map(taskItem),
});

/** `items` — сама задача, если она без даты, и её подзадачи без даты. */
function taskItem(items: readonly UndatedItem[]): HTMLElement {
  const [first] = items;
  const taskUndated = items.some((item) => item.subtaskText === null);
  const subtasks = items.flatMap((item) => (item.subtaskText === null ? [] : [item.subtaskText]));
  return el(
    "li",
    { className: "completed-task" },
    el(
      "div",
      { className: taskUndated ? "item" : "item heading-only" },
      first === undefined ? null : taskLink(first.taskTitle, first.listShortId, first.taskShortId),
    ),
    subtasks.length === 0
      ? null
      : el(
          "ul",
          { className: "subtasks" },
          ...subtasks.map((text) =>
            el("li", {}, el("div", { className: "item" }, el("span", { className: "title" }, text))),
          ),
        ),
  );
}
