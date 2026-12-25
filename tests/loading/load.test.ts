import { describe, expect, test, vi } from "vitest";
import { loadAll, loadSince } from "../../src/loading/load";
import type { HistoryEvent, Task, TaskList } from "../../src/report/model";
import { findUndated } from "../../src/report/undated";
import type { Api } from "../../src/zenkit/api";
import { ZenkitError } from "../../src/zenkit/errors";
import type { Folder } from "../../src/zenkit/parse";
import { event, moved, task, taskClosed } from "../report/builders";

const list = (id: number, name: string, folderId: number): TaskList => ({ id, shortId: `l${id}`, name, folderId });
const FOLDERS: Folder[] = [
  { id: 1, name: "Дом", lists: [list(10, "Ремонт", 1), list(11, "Покупки", 1)] },
  { id: 2, name: "Работа", lists: [list(20, "Проект", 2)] },
  { id: 3, name: "Старое", lists: [] },
];
const EVENTS: Record<number, HistoryEvent[]> = {
  1: [event(5, taskClosed, { listId: 10 })],
  2: [],
  3: [event(6, moved("new", "l20"), { listId: 30 })],
};

const unavailable = () => new ZenkitError("unavailable", "нет ответа");

function mocks() {
  const feed = async (folderId: number, _since?: number) => EVENTS[folderId] ?? [];
  return {
    checkKey: vi.fn(async () => undefined),
    folders: vi.fn(async () => FOLDERS),
    tasks: vi.fn(async (listId: number): Promise<Task[]> => [task({ shortId: `t${listId}`, listId })]),
    eventsSince: vi.fn(feed),
    allEvents: vi.fn(feed),
  };
}

const setup = (overrides: Partial<Api>): Api => ({ ...mocks(), ...overrides });

/** Функция, которая для перечисленных `id` бросает ошибку, а для остальных вызывает `otherwise`. */
const failFor =
  <T>(ids: number[], otherwise: (id: number) => Promise<T>, error = unavailable) =>
  async (id: number): Promise<T> => {
    if (ids.includes(id)) {
      throw error();
    }
    return otherwise(id);
  };

const reason = (promise: Promise<unknown>) =>
  promise.then(
    () => "загружено",
    (error: unknown) => (error as ZenkitError).reason,
  );

const loaders = [
  ["loadSince", (api: Api) => loadSince(api, 100, 777)],
  ["loadAll", (api: Api) => loadAll(api, 777)],
] as const;

describe("loadSince", () => {
  test("загружает задачи только затронутых списков и списков, в которые перенесли задачи", async () => {
    const api = mocks();

    const snapshot = await loadSince(api, 100, 777);

    expect(api.eventsSince.mock.calls).toEqual([[1, 100], [2, 100], [3, 100]]);
    expect(api.tasks.mock.calls.map((call) => call[0])).toEqual([10, 20]);
    expect(snapshot).toEqual({
      lists: FOLDERS.flatMap((folder) => folder.lists),
      events: [...EVENTS[1]!, ...EVENTS[3]!],
      tasks: [task({ shortId: "t10", listId: 10 }), task({ shortId: "t20", listId: 20 })],
      failedLists: [],
      since: 100,
      loadedAt: 777,
    });
    expect(api.allEvents).not.toHaveBeenCalled();
  });
});

describe("loadAll", () => {
  test("загружает всю историю и задачи всех списков", async () => {
    const api = mocks();
    const snapshot = await loadAll(api, 777);
    expect(api.allEvents).toHaveBeenCalledTimes(3);
    expect(snapshot.tasks.map((item) => item.listId)).toEqual([10, 11, 20]);
    expect(snapshot).toMatchObject({ failedLists: [], since: null, loadedAt: 777 });
    expect(api.eventsSince).not.toHaveBeenCalled();
  });

  test("задача, закрытая во время загрузки, не попадает в элементы без даты", async () => {
    let closed = false;
    const step = () => new Promise((resolve) => setTimeout(resolve, 5));
    const api = setup({
      folders: async () => [FOLDERS[0]!],
      tasks: async (listId) => {
        const result = [task({ shortId: `t${listId}`, listId, closed })];
        await step();
        return result;
      },
      allEvents: async () => {
        const result = closed ? [event(5, taskClosed, { task: "t10", listId: 10 })] : [];
        await step();
        return result;
      },
    });
    const loading = loadAll(api, 777);
    await Promise.resolve();
    setTimeout(() => (closed = true), 2);
    expect(findUndated(await loading)).toEqual([]);
  });
});

describe.each(loaders)("%s: ошибка всей загрузки", (_name, load) => {
  test("ключ не принят, хотя перечень папок пришёл пустым без ошибки", async () => {
    const checkKey = async () => {
      throw new ZenkitError("key-rejected", "401");
    };
    expect(await reason(load(setup({ checkKey, folders: vi.fn(async () => []) })))).toBe("key-rejected");
  });

  test("отказ в ключе важнее более раннего сбоя перечня папок", async () => {
    const checkKey = async () => {
      await new Promise((resolve) => setTimeout(resolve, 5));
      throw new ZenkitError("key-rejected", "401");
    };
    const folders = async () => {
      throw unavailable();
    };
    expect(await reason(load(setup({ checkKey, folders })))).toBe("key-rejected");
  });

  test("не загружен перечень папок", async () => {
    const folders = async () => {
      throw new ZenkitError("unexpected", "формат");
    };
    expect(await reason(load(setup({ folders })))).toBe("unexpected");
  });

  test("не загружена ни одна лента: ошибка первой папки, даже если она пришла последней", async () => {
    const feed = async (id: number): Promise<HistoryEvent[]> => {
      await new Promise((resolve) => setTimeout(resolve, id === 1 ? 5 : 0));
      throw id === 1 ? new ZenkitError("offline", "нет сети") : unavailable();
    };
    expect(await reason(load(setup({ eventsSince: feed, allEvents: feed })))).toBe("offline");
  });

  test("ошибка в коде портала не выдаётся за неполный отчёт", async () => {
    const tasks = async () => {
      throw new TypeError("ошибка в коде");
    };
    await expect(load(setup({ tasks }))).rejects.toThrow(TypeError);
  });
});

describe.each(loaders)("%s: неполные данные", (_name, load) => {
  const feed = async (folderId: number) => EVENTS[folderId] ?? [];
  const tasks = async (listId: number) => [task({ shortId: `t${listId}`, listId })];

  test("сбой ленты — не загружены все списки папки, по алфавиту", async () => {
    const failing = failFor([1], feed);
    const snapshot = await load(setup({ eventsSince: failing, allEvents: failing }));
    expect(snapshot.failedLists).toEqual(["Покупки", "Ремонт"]);
    expect(snapshot.events).toEqual(EVENTS[3]);
  });

  test("сбой ленты папки без списков — названа папка", async () => {
    const failing = failFor([3], feed);
    const snapshot = await load(setup({ eventsSince: failing, allEvents: failing }));
    expect(snapshot.failedLists).toEqual(["папка «Старое»"]);
  });

  test("сбой полей или задач — не загружен один список", async () => {
    const snapshot = await load(setup({ tasks: failFor([10], tasks) }));
    expect(snapshot.failedLists).toEqual(["Ремонт"]);
    expect(snapshot.tasks.some((item) => item.listId === 20)).toBe(true);
  });

  test("список не повторяется, если не загрузились и лента, и задачи", async () => {
    const failing = failFor([2], feed);
    const snapshot = await load(
      setup({ eventsSince: failing, allEvents: failing, tasks: failFor([20], tasks) }),
    );
    expect(snapshot.failedLists).toEqual(["Проект"]);
  });
});

test("в учётной записи без папок загрузка завершается без ошибки", async () => {
  const snapshot = await loadSince(setup({ folders: async () => [] }), 100, 777);
  expect(snapshot).toMatchObject({ lists: [], events: [], tasks: [], failedLists: [] });
});
