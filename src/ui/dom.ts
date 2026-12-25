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

/** Сообщение об ошибке; программа чтения с экрана произносит его сразу. */
export const alertBox = (...children: readonly Child[]): HTMLElement =>
  el("div", { className: "alert", role: "alert" }, ...children);

export const loadingBox = (...notes: readonly string[]): HTMLElement =>
  el(
    "div",
    { className: "loading", role: "status" },
    el("p", {}, "Загружаем данные из Zenkit…"),
    ...notes.map((note) => el("p", { className: "note" }, note)),
  );

export const nameList = (names: readonly string[]): HTMLElement =>
  el("ul", { className: "names" }, ...names.map((name) => el("li", {}, name)));
