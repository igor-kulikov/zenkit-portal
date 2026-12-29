import { readFileSync } from "node:fs";
import { beforeEach, expect, test } from "vitest";
import { createSession } from "../../src/loading/session";
import { dayBounds, shiftDate } from "../../src/report/dayBounds";
import { buildDayReport } from "../../src/report/dayReport";
import { findUndated } from "../../src/report/undated";
import { createScheduler } from "../../src/zenkit/scheduler";

/**
 * Работает с настоящей учётной записью Zenkit. Выводить можно только числа:
 * названия списков и задач — личные данные.
 */
const apiKey = readFileSync(new URL("../../../.zenkit-portal/api-key.txt", import.meta.url), "utf8").trim();

/** Числа, посчитанные 2026-12-25 (research.md, «У части закрытых элементов даты нет»). */
const UNDATED_TASKS = 84;
const UNDATED_SUBTASKS = 531;

/** За минуту Zenkit забывает прежние запросы и снова разрешает полный лимит. */
const LIMIT_RESET_MS = 61_000;

const count = { requests: 0, limited: 0 };
/** Обращались ли к Zenkit прежние проверки этого запуска. */
let limitUsed = false;

// Сессия одна на все проверки, как в портале: иначе она не учтёт запросы предыдущей проверки в лимите Zenkit.
const { cache, priorities } = createSession({
  apiKey,
  clock: Date.now,
  scheduler: createScheduler(),
  fetch: async (input, init) => {
    refuseWrites(String(input), init);
    count.requests++;
    limitUsed = true;
    await preflight(String(input), init);
    const response = await fetch(input, init);
    if (response.status === 429) {
      count.limited++;
    }
    return response;
  },
});

beforeEach(() => {
  count.requests = 0;
  count.limited = 0;
});

/** Проверка только читает: запрос, который изменил бы данные владельца, не отправляется. */
function refuseWrites(url: string, init?: RequestInit): void {
  const method = init?.method ?? "GET";
  if (method !== "GET" && !(method === "POST" && /\/entries(\/filter)?$/.test(url))) {
    throw new Error(`Проверка на настоящих данных не должна отправлять ${method}`);
  }
}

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

test("листание на восемь дней назад", async () => {
  const yesterday = shiftDate(today(), -1);
  const loadFrom = dayBounds(shiftDate(yesterday, -7)).start;

  const started = performance.now();
  const failed = new Set<string>();
  let closed = 0;
  for (let days = 0; days <= 7; days++) {
    const date = shiftDate(yesterday, -days);
    const bounds = dayBounds(date);
    const report = buildDayReport({ date, bounds, ...(await cache.since(bounds.start, loadFrom)) });
    closed += report.closedTaskCount + report.closedSubtaskCount;
    report.failedLists.forEach((name) => failed.add(name));
  }
  const seconds = (performance.now() - started) / 1000;

  console.log(
    `Восемь дней: ${seconds.toFixed(1)} с, запросов ${count.requests}, ответов 429 — ${count.limited}, ` +
      `закрыто всего ${closed}, незагруженных списков ${failed.size}`,
  );
  expect(failed.size).toBe(0);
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

// Стоит последней: ей нужен полный лимит запросов, как при первом открытии портала.
test("экран приоритетов", { timeout: LIMIT_RESET_MS + 120_000 }, async () => {
  if (limitUsed) {
    await new Promise((resolve) => setTimeout(resolve, LIMIT_RESET_MS));
  }

  const started = performance.now();
  await priorities.load();
  const seconds = (performance.now() - started) / 1000;

  const { snapshot, loadError, queue } = priorities.state();
  console.log(
    `Приоритеты: ${seconds.toFixed(1)} с, запросов ${count.requests}, ответов 429 — ${count.limited}, ` +
      `списков ${snapshot?.lists.length}, папок ${snapshot?.folders.length}, открытых задач ${snapshot?.tasks.length}, ` +
      `в очереди ${queue.length}, незагруженных списков ${snapshot?.failedLists.length}`,
  );
  expect(loadError).toBeNull();
  expect(snapshot?.failedLists.length).toBe(0);
  expect(seconds).toBeLessThan(15);
});
