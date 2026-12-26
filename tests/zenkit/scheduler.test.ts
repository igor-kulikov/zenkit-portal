import { afterEach, beforeEach, expect, test, vi } from "vitest";
import { createScheduler } from "../../src/zenkit/scheduler";
import type { Priority, RequestLog, Scheduler } from "../../src/zenkit/scheduler";

beforeEach(() => vi.useFakeTimers());
afterEach(() => vi.useRealTimers());

/** Ставит в очередь `count` запросов и возвращает функцию, которая сообщает, сколько из них отправлено. */
function enqueue(scheduler: Scheduler, count: number, priority: Priority, signal?: AbortSignal) {
  let sent = 0;
  const results = Array.from({ length: count }, () =>
    scheduler.run(async () => void sent++, priority, signal).then(
      () => "готово",
      (error: Error) => error.message,
    ),
  );
  return { sent: () => sent, results: Promise.all(results) };
}

function sharedLog(): RequestLog {
  let times: readonly number[] = [];
  return { read: () => times, write: (value) => (times = value) };
}

const wait = (ms: number) => vi.advanceTimersByTimeAsync(ms);

test("отчёт — не больше 120 запросов за 61 секунду, остальные ждут и не теряются", async () => {
  const queued = enqueue(createScheduler(), 250, "screen");
  await wait(0);
  expect(queued.sent()).toBe(120);
  await wait(60_999);
  expect(queued.sent()).toBe(120);
  await wait(1);
  expect(queued.sent()).toBe(240);
  await wait(61_000);
  expect(queued.sent()).toBe(250);
  expect(new Set(await queued.results)).toEqual(new Set(["готово"]));
});

test("вся история — не больше 90, и отчёт, открытый во время её загрузки, не ждёт", async () => {
  const scheduler = createScheduler();
  const history = enqueue(scheduler, 150, "history");
  await wait(5_000);
  expect(history.sent()).toBe(90);

  const report = enqueue(scheduler, 30, "screen");
  await wait(0);
  expect(report.sent()).toBe(30);
  expect(history.sent()).toBe(90);
  await wait(66_000);
  expect(history.sent()).toBe(150);
});

test("запросы отчёта идут раньше запросов истории, которые уже стоят в очереди", async () => {
  const scheduler = createScheduler();
  const order: string[] = [];
  const request = (name: string) => async () => {
    order.push(name);
    await new Promise((resolve) => setTimeout(resolve, 10));
  };
  for (let i = 0; i < 8; i++) {
    void scheduler.run(request("history"), "history");
  }
  void scheduler.run(request("months"), "months");
  void scheduler.run(request("screen"), "screen");
  await wait(50);
  expect(order.slice(6)).toEqual(["screen", "months", "history", "history"]);
});

test("загрузка за несколько месяцев оставляет в лимите место для отчёта за сегодня", async () => {
  const scheduler = createScheduler();
  const months = enqueue(scheduler, 100, "months");
  await wait(0);
  expect(months.sent()).toBe(90);
  const report = enqueue(scheduler, 30, "screen");
  await wait(0);
  expect(report.sent()).toBe(30);
});

test("запросы другой вкладки или до перезагрузки страницы учитываются", async () => {
  const log = sharedLog();
  await enqueue(createScheduler(log), 100, "screen").results;
  await wait(30_000);
  const afterReload = enqueue(createScheduler(log), 50, "screen");
  await wait(0);
  expect(afterReload.sent()).toBe(20);
  await wait(31_000);
  expect(afterReload.sent()).toBe(50);
});

test("если часы перевели назад, очередь не останавливается", async () => {
  const log = sharedLog();
  log.write(Array.from({ length: 120 }, () => Date.now() + 3_600_000));
  const queued = enqueue(createScheduler(log), 1, "screen");
  await wait(0);
  expect(queued.sent()).toBe(1);
});

test("отмена убирает запросы из очереди, остальные продолжаются", async () => {
  const scheduler = createScheduler();
  const abort = new AbortController();
  const cancelled = enqueue(scheduler, 130, "screen", abort.signal);
  await wait(0);
  const other = enqueue(scheduler, 5, "screen");
  abort.abort();
  expect((await cancelled.results).filter((result) => result === "Запрос отменён")).toHaveLength(10);

  await wait(61_000);
  expect(cancelled.sent()).toBe(120);
  expect(other.sent()).toBe(5);
  expect(await enqueue(scheduler, 1, "screen", abort.signal).results).toEqual(["Запрос отменён"]);
});
