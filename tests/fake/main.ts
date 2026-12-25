import "../../src/style.css";
import { startApp } from "../../src/ui/app";
import { FAKE_NOW, fakeZenkit, json } from "./fakeZenkit";

/**
 * Состояние экрана выбирается в адресе после `#`, например `http://localhost:5174/?view=undated#partial`.
 * Подходит любой ключ, кроме `wrong`. Сегодня здесь всегда 25 декабря 2026 года.
 */
const states: Record<string, (path: string) => Response | Promise<Response> | undefined> = {
  "#loading": () => new Promise(() => undefined),
  "#error": () => json({}, 404),
  "#partial": (path) => (/^\/(lists\/11|workspaces\/3)\//.test(path) ? json({}, 404) : undefined),
};

startApp({
  root: document.querySelector<HTMLElement>("#app")!,
  fetch: fakeZenkit(states[location.hash]),
  clock: () => FAKE_NOW,
});
