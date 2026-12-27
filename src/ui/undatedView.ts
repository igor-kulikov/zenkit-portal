import type { UndatedItem } from "../report/model";
import type { ZenkitErrorReason } from "../zenkit/errors";
import { alertBox, button, el, loadingBox, nameList, screenLink, taskLink } from "./dom";
import type { Navigate } from "./dom";
import { errorText } from "./errorText";
import { subtasksText, tasksText } from "./plurals";

export type UndatedState =
  | { readonly status: "loading" }
  | { readonly status: "ready"; readonly items: readonly UndatedItem[] }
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
    el("h1", {}, "Закрытые элементы без даты"),
    el("p", { className: "note" }, "Zenkit не хранит, когда они закрыты"),
    el("nav", { className: "links" }, screenLink("Вернуться к отчёту", { view: "report", date: null }, navigate)),
    ...content(state, onRetry),
  );
}

function content(state: UndatedState, onRetry: () => void): Node[] {
  switch (state.status) {
    case "loading":
      return [loadingBox("Это займёт 1–2 минуты: Zenkit ограничивает число запросов")];
    case "error":
      return [alertBox(el("p", {}, errorText(state.reason)), button("Повторить", onRetry))];
    case "incomplete":
      return [
        alertBox(
          el("p", {}, "Не удалось загрузить всю историю Zenkit"),
          el("p", {}, "Не загружены списки:"),
          nameList(state.failedLists),
          button("Повторить", onRetry),
        ),
      ];
    case "ready":
      return itemsContent(state.items);
  }
}

function itemsContent(items: readonly UndatedItem[]): Node[] {
  if (items.length === 0) {
    return [el("p", { className: "empty" }, "Элементов без даты нет")];
  }
  const taskCount = items.filter((item) => item.subtaskText === null).length;
  const total = `${tasksText(taskCount)} и ${subtasksText(items.length - taskCount)}`;
  const lists = [...Map.groupBy(items, (item) => item.listId).values()];
  return [el("p", { className: "total" }, total), ...lists.map(listSection)];
}

function listSection(items: readonly UndatedItem[]): HTMLElement {
  const tasks = [...Map.groupBy(items, (item) => item.taskShortId).values()];
  return el(
    "section",
    { className: "list" },
    el("h2", {}, items[0]?.listName ?? ""),
    el("ul", { className: "tasks" }, ...tasks.map(taskItem)),
  );
}

/** `items` — сама задача, если она без даты, и её подзадачи без даты. */
function taskItem(items: readonly UndatedItem[]): HTMLElement {
  const [first] = items;
  const taskUndated = items.some((item) => item.subtaskText === null);
  const subtasks = items.flatMap((item) => (item.subtaskText === null ? [] : [item.subtaskText]));
  return el(
    "li",
    {},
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
