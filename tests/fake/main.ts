import "../../src/style.css";
import { startApp } from "../../src/ui/app";
import { createFakeZenkit, FAKE_NOW, json, LISTS, priorityUuid } from "./fakeZenkit";
import type { FakeZenkit, Override } from "./fakeZenkit";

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

/** Дополняет очередь до 30 задач из трёх списков; у некоторых длинные названия. */
function fillQueue({ entries }: FakeZenkit): void {
  const lists = [LISTS.shopping, LISTS.repair, LISTS.contracts];
  for (let number = 5; number <= 30; number++) {
    const listId = lists[number % 3]!;
    const long = number % 7 === 0 ? ": сравнить цены в трёх магазинах и записать, где дешевле с доставкой" : "";
    entries.push({
      id: 1000 + number,
      shortId: `t-long-${number}`,
      listId,
      displayString: `Задача номер ${number}${long}`,
      sortOrder: String(100 + number),
      "stage-uuid_categories": [1000],
      checklists: [],
      [`${priorityUuid(listId)}_number`]: number * 1000,
    });
  }
}

const zenkit = createFakeZenkit(states[location.hash]);
if (location.hash === "#long") {
  fillQueue(zenkit);
}

startApp({
  root: document.querySelector<HTMLElement>("#app")!,
  fetch: zenkit.fetch,
  clock: () => FAKE_NOW,
});
