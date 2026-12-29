import { expect, test, vi } from "vitest";
import { createSession } from "../../src/loading/session";
import { createScheduler } from "../../src/zenkit/scheduler";
import type { Priority } from "../../src/zenkit/scheduler";
import { FAKE_NOW, fakeZenkit } from "../fake/fakeZenkit";

const clock = () => FAKE_NOW;

test("после закрытия идущие запросы прерваны, новые с этим ключом не отправляются", async () => {
  const signals: AbortSignal[] = [];
  const fetch = vi.fn<typeof globalThis.fetch>(
    (_url, init) =>
      new Promise((_resolve, reject) => {
        const signal = init!.signal!;
        signals.push(signal);
        signal.addEventListener("abort", () => reject(new Error("aborted")));
      }),
  );
  const session = createSession({ apiKey: "key", fetch, clock, scheduler: createScheduler() });
  // Каждая загрузка начинается с двух запросов, а одновременно идут не больше шести. Для более раннего дня
  // идущая загрузка не подходит, поэтому каждая начинается отдельно.
  const loads = [4, 3, 2, 1].map((day) => session.cache.since(day));
  await Promise.resolve();
  expect(fetch).toHaveBeenCalledTimes(6);

  session.close();

  const results = await Promise.allSettled(loads);
  expect(results.every((result) => result.status === "rejected")).toBe(true);
  expect(signals.every((signal) => signal.aborted)).toBe(true);
  await expect(session.checkKey()).rejects.toMatchObject({ reason: "unavailable" });
  expect(fetch).toHaveBeenCalledTimes(6);
});

test("после сброса кэша запросы прежних загрузок прерваны, а новые загрузки работают", async () => {
  const signals: AbortSignal[] = [];
  const answer = fakeZenkit();
  let hang = true;
  const session = createSession({
    apiKey: "key",
    clock,
    scheduler: createScheduler(),
    fetch: (url, init) => {
      if (!hang) {
        return answer(url, init);
      }
      return new Promise((_resolve, reject) => {
        signals.push(init!.signal!);
        init!.signal!.addEventListener("abort", () => reject(new Error("aborted")));
      });
    },
  });
  const abandoned = session.cache.all();
  await Promise.resolve();
  expect(signals).toHaveLength(2);

  session.cache.clear();
  hang = false;

  await expect(abandoned).rejects.toMatchObject({ reason: "unavailable" });
  expect(signals.every((signal) => signal.aborted)).toBe(true);
  await expect(session.cache.since(FAKE_NOW)).resolves.toMatchObject({ failedLists: [] });
});

test("отчёт загружается с приоритетом экрана, давняя дата и вся история — с приоритетом истории", async () => {
  const scheduler = createScheduler();
  const priorities = new Set<Priority>();
  const session = createSession({
    apiKey: "key",
    fetch: fakeZenkit(),
    clock,
    scheduler: {
      run(action, priority, signal) {
        priorities.add(priority);
        return scheduler.run(action, priority, signal);
      },
    },
  });
  await session.cache.since(FAKE_NOW);
  expect([...priorities]).toEqual(["screen"]);
  priorities.clear();
  await session.cache.since(FAKE_NOW - 400 * 86_400_000);
  expect([...priorities]).toEqual(["history"]);
  priorities.clear();
  await session.cache.all();
  expect([...priorities]).toEqual(["history"]);
});

test("отчёт и приоритеты загружаются отдельно, но через один общий лимит", async () => {
  const scheduler = createScheduler();
  const priorities: Priority[] = [];
  const requests: string[] = [];
  const session = createSession({
    apiKey: "key",
    fetch: fakeZenkit((path) => {
      requests.push(path);
      return undefined;
    }),
    clock,
    scheduler: {
      run(action, priority, signal) {
        priorities.push(priority);
        return scheduler.run(action, priority, signal);
      },
    },
  });
  await session.cache.since(FAKE_NOW);
  expect(requests).not.toContain("/users/me/entries");
  expect(session.priorities.state().snapshot).toBeNull();

  requests.length = 0;
  priorities.length = 0;
  await session.priorities.load();
  expect(requests).toHaveLength(8);
  expect(priorities).toEqual(Array(8).fill("screen"));
  // Данные отчёта остались.
  await session.cache.since(FAKE_NOW);
  expect(requests).toHaveLength(8);
});

test("закрытие прерывает загрузку приоритетов", async () => {
  const signals: AbortSignal[] = [];
  const session = createSession({
    apiKey: "key",
    clock,
    scheduler: createScheduler(),
    fetch: (_url, init) =>
      new Promise((_resolve, reject) => {
        signals.push(init!.signal!);
        init!.signal!.addEventListener("abort", () => reject(new Error("aborted")));
      }),
  });
  const listener = vi.fn();
  session.priorities.subscribe(listener);
  const loading = session.priorities.load();
  await Promise.resolve();
  listener.mockClear();
  session.close();
  await loading;
  expect(signals).toHaveLength(2);
  expect(signals.every((signal) => signal.aborted)).toBe(true);
  expect(listener).not.toHaveBeenCalled();
});

test("закрытие прерывает запись, и она не повторяется", async () => {
  const writes: AbortSignal[] = [];
  const answer = fakeZenkit();
  const session = createSession({
    apiKey: "key",
    clock,
    scheduler: createScheduler(),
    fetch: (url, init) =>
      init?.method === "PUT"
        ? new Promise((_resolve, reject) => {
            writes.push(init.signal!);
            init.signal!.addEventListener("abort", () => reject(new Error("aborted")));
          })
        : answer(url, init),
  });
  await session.priorities.load();
  session.priorities.move({ kind: "remove", task: "t-lamp" });
  session.priorities.move({ kind: "remove", task: "t-food" });
  await vi.waitFor(() => expect(writes).toHaveLength(1));
  const listener = vi.fn();
  session.priorities.subscribe(listener);
  session.close();
  await new Promise((resolve) => setTimeout(resolve, 20));
  expect(writes).toHaveLength(1);
  expect(writes[0]!.aborted).toBe(true);
  expect(listener).not.toHaveBeenCalled();
});
