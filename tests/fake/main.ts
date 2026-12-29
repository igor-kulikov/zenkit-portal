import "../../src/style.css";
import { startApp } from "../../src/ui/app";
import { FAKE_NOW, fakeZenkit, json, LISTS } from "./fakeZenkit";
import type { Override } from "./fakeZenkit";

/**
 * Состояние экрана выбирается в адресе после `#`, например `http://localhost:5174/?view=undated#partial`.
 * Подходит любой ключ, кроме `wrong`. Сегодня здесь всегда 25 декабря 2026 года.
 */
const states: Record<string, Override> = {
  "#loading": () => new Promise(() => undefined),
  "#error": () => json({}, 404),
  "#partial": (path) => (/^\/(lists\/11|workspaces\/3)\//.test(path) ? json({}, 404) : undefined),
  // Временный сбой записи: портал несколько секунд повторяет запрос сам.
  "#save-error": (_path, method) => (method === "PUT" ? json({}, 503) : undefined),
  "#forbidden": (path, method) =>
    method === "PUT" && path.startsWith(`/lists/${LISTS.shopping}/`) ? json({}, 403) : undefined,
};

startApp({
  root: document.querySelector<HTMLElement>("#app")!,
  fetch: fakeZenkit(states[location.hash]),
  clock: () => FAKE_NOW,
});
