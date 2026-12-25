import { readFileSync } from "node:fs";
import { beforeEach, expect, test } from "vitest";
import { createCache } from "../../src/loading/cache";
import { dayBounds } from "../../src/report/dayBounds";
import { buildDayReport } from "../../src/report/dayReport";
import { findUndated } from "../../src/report/undated";
import { createApi } from "../../src/zenkit/api";
import { createHttp } from "../../src/zenkit/http";

/**
 * Работает с настоящей учётной записью Zenkit. Выводить можно только числа:
 * названия списков и задач — личные данные.
 */
const apiKey = readFileSync(new URL("../../../.zenkit-portal/api-key.txt", import.meta.url), "utf8").trim();

/** Числа, посчитанные 2026-12-25 (research.md, «У части закрытых элементов даты нет»). */
const UNDATED_TASKS = 84;
const UNDATED_SUBTASKS = 531;

const count = { requests: 0, limited: 0 };

// Клиент один на все проверки, как в портале: иначе он не учтёт запросы предыдущей проверки в лимите Zenkit.
const http = createHttp({
  apiKey,
  fetch: async (input, init) => {
    count.requests++;
    await preflight(String(input), init);
    const response = await fetch(input, init);
    if (response.status === 429) {
      count.limited++;
    }
    return response;
  },
  sleep: (ms) => new Promise((resolve) => setTimeout(resolve, ms)),
});
const cache = createCache(createApi(http), Date.now);

beforeEach(() => {
  count.requests = 0;
  count.limited = 0;
});

/** Проверочный запрос, который браузер отправляет перед каждым запросом к Zenkit. */
async function preflight(url: string, init?: RequestInit): Promise<void> {
  const response = await fetch(url, {
    method: "OPTIONS",
    headers: {
      Origin: "http://localhost:4173",
      "Access-Control-Request-Method": init?.method ?? "GET",
      "Access-Control-Request-Headers": Object.keys(init?.headers ?? {}).join(",").toLowerCase(),
    },
  });
  await response.body?.cancel();
  if (response.status === 429) {
    count.limited++;
  }
  // Браузер в этом случае не отправил бы сам запрос.
  if (!response.ok) {
    throw new TypeError(`Проверочный запрос отклонён: ${response.status}`);
  }
}

function today(): string {
  const now = new Date();
  const two = (value: number) => String(value).padStart(2, "0");
  return `${now.getFullYear()}-${two(now.getMonth() + 1)}-${two(now.getDate())}`;
}

test("отчёт за сегодня", async () => {
  const date = today();
  const bounds = dayBounds(date);

  const started = performance.now();
  const snapshot = await cache.since(bounds.start);
  const report = buildDayReport({ date, bounds, ...snapshot });
  const seconds = (performance.now() - started) / 1000;

  console.log(
    `Сегодня: ${seconds.toFixed(1)} с, запросов ${count.requests}, ответов 429 — ${count.limited}, задач ${report.closedTaskCount}, ` +
      `подзадач ${report.closedSubtaskCount}, незагруженных списков ${report.failedLists.length}`,
  );
  expect(report.failedLists.length).toBe(0);
  expect(seconds).toBeLessThan(10);
});

test("элементы без даты", async () => {
  const started = performance.now();
  const snapshot = await cache.all();
  const undated = findUndated(snapshot);
  const seconds = (performance.now() - started) / 1000;

  const tasks = undated.filter((item) => item.subtaskText === null).length;
  const subtasks = undated.length - tasks;
  console.log(
    `Без даты: ${seconds.toFixed(1)} с, запросов ${count.requests}, ответов 429 — ${count.limited}, списков ${snapshot.lists.length}, ` +
      `событий ${snapshot.events.length}, задач ${tasks}, подзадач ${subtasks}, ` +
      `незагруженных списков ${snapshot.failedLists.length}`,
  );
  expect(snapshot.failedLists.length).toBe(0);
  expect(Math.abs(tasks - UNDATED_TASKS)).toBeLessThanOrEqual(UNDATED_TASKS * 0.05);
  expect(Math.abs(subtasks - UNDATED_SUBTASKS)).toBeLessThanOrEqual(UNDATED_SUBTASKS * 0.05);
});
