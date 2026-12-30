import { routeUrl } from "./route";
import type { ScreenRoute } from "./route";

export type Navigate = (route: ScreenRoute) => void;

type Child = Node | string | null;

/** Создаёт элемент. Строки попадают в страницу как текст: HTML из них не выполняется. */
export function el<Tag extends keyof HTMLElementTagNameMap>(
  tag: Tag,
  props: Partial<HTMLElementTagNameMap[Tag]> = {},
  ...children: readonly Child[]
): HTMLElementTagNameMap[Tag] {
  const element = Object.assign(document.createElement(tag), props);
  element.append(...children.filter((child) => child !== null));
  return element;
}

export function button(text: string, onClick: () => void): HTMLButtonElement {
  const element = el("button", { type: "button" }, text);
  element.addEventListener("click", onClick);
  return element;
}

/** Ссылка на экран портала: обычный щелчок не перезагружает страницу. */
export function screenLink(text: string, route: ScreenRoute, navigate: Navigate): HTMLAnchorElement {
  const element = el("a", { href: routeUrl(route) }, text);
  element.addEventListener("click", (event) => {
    if (event.ctrlKey || event.metaKey || event.shiftKey || event.altKey) {
      return;
    }
    event.preventDefault();
    navigate(route);
  });
  return element;
}

const TODO_URL = "https://todo.zenkit.com";

export const listUrl = (shortId: string): string => `${TODO_URL}/c/${encodeURIComponent(shortId)}`;

/**
 * Название задачи со ссылкой на неё в Zenkit To Do. Ссылка открывается в новой вкладке, чтобы
 * загруженный отчёт остался на экране.
 */
export const taskLink = (title: string, listShortId: string, taskShortId: string): HTMLAnchorElement =>
  el(
    "a",
    {
      className: "title",
      href: `${TODO_URL}/i/${encodeURIComponent(listShortId)}/${encodeURIComponent(taskShortId)}`,
      target: "_blank",
      rel: "noopener noreferrer",
    },
    title,
  );

/** Сообщение об ошибке; программа чтения с экрана произносит его сразу. */
export const alertBox = (...children: readonly Child[]): HTMLElement =>
  el("div", { className: "alert", role: "alert" }, ...children);

export const loadingBox = (...notes: readonly string[]): HTMLElement =>
  el(
    "div",
    { className: "loading", role: "status" },
    el("p", {}, "Loading data from Zenkit…"),
    ...notes.map((note) => el("p", { className: "note" }, note)),
  );

export const nameList = (names: readonly string[]): HTMLElement =>
  el("ul", { className: "names" }, ...names.map((name) => el("li", {}, name)));

/**
 * Приводит содержимое `parent` к `nodes`. Узлы, которые уже стоят на месте, не трогает: они сохраняют фокус,
 * введённый текст и прокрутку.
 */
export function syncChildren(parent: ParentNode & Node, nodes: readonly Node[]): void {
  const wanted = new Set(nodes);
  [...parent.childNodes].filter((node) => !wanted.has(node)).forEach((node) => node.remove());
  nodes.forEach((node, index) => {
    const current = parent.childNodes[index] ?? null;
    if (current !== node) {
      parent.insertBefore(node, current);
    }
  });
}
