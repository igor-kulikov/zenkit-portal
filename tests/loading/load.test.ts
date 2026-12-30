import { describe, expect, test, vi } from "vitest";
import { loadAll, loadSince } from "../../src/loading/load";
import type { TodoFolder, TodoList } from "../../src/priorities/model";
import type { HistoryEvent, Task } from "../../src/report/model";
import { findUndated } from "../../src/report/undated";
import type { Api } from "../../src/zenkit/api";
import { ZenkitError } from "../../src/zenkit/errors";
import { event, moved, task, taskClosed, taskReopened } from "../report/builders";

const list = (id: number, name: string, folderId: number): TodoList => ({
  id,
  shortId: `l${id}`,
  name,
  folderId,
  sortOrder: null,
});
const folder = (id: number, name: string, ...lists: TodoList[]): TodoFolder => ({
  id,
  name,
  parentId: null,
  isFolder: true,
  sortOrder: null,
  lists,
});
const FOLDERS: TodoFolder[] = [
  folder(1, "Дом", list(10, "Ремонт", 1), list(11, "Покупки", 1)),
  folder(2, "Работа", list(20, "Проект", 2)),
  folder(3, "Старое"),
];
const EVENTS: Record<number, HistoryEvent[]> = {
  1: [event(5, taskClosed, { listId: 10 })],
  2: [],
  3: [event(6, moved("new", "l20"), { listId: 30 })],
};

/** Начало загрузки; события из `EVENTS` намного старше. */
const NOW = 100_000_000;

const unavailable =() => new ZenkitError("unavailable", "нет ответа");

function mocks() {
  const feed = async (folderId: number, _since?: number) => EVENTS[folderId] ?? [];
  return {
    folderOrder: vi.fn(async (): Promise<number[] | null> => [2, 1]),
    todoFolders: vi.fn(async () => FOLDERS),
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
  ["loadSince", (api: Api) => loadSince(api, 100, NOW)],
  ["loadAll", (api: Api) => loadAll(api, NOW)],
] as const;

describe("loadSince", () => {
  test("загружает задачи только затронутых списков и списков, в которые перенесли задачи", async () => {
    const api = mocks();

    const snapshot = await loadSince(api, 100, 777);

    expect(api.eventsSince.mock.calls).toEqual([[1, 100], [2, 100], [3, 100]]);
    expect(api.tasks.mock.calls.map((call) => call[0])).toEqual([10, 20]);
    expect(snapshot).toEqual({
      folders: FOLDERS,
      folderOrder: [2, 1],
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
    const snapshot = await loadAll(api, NOW);
    expect(api.allEvents).toHaveBeenCalledTimes(3);
    expect(snapshot.tasks.map((item) => item.listId)).toEqual([10, 11, 20]);
    expect(snapshot).toMatchObject({ failedLists: [], since: null, loadedAt: NOW });
    expect(api.eventsSince).not.toHaveBeenCalled();
  });

  describe("изменения во время загрузки не создают элементов без даты", () => {
    const LATER = NOW + 30_000;
    const inList10 = { task: "t", listId: 10 };
    const closedBefore = event(5, taskClosed, inList10);
    const open = task({ shortId: "t", listId: 10 });
    const done = { ...open, closed: true };

    test.each<[string, Task, HistoryEvent[], Task]>([
      ["closed", open, [event(LATER, taskClosed, inList10)], done],
      ["снова открыта", done, [closedBefore, event(LATER, taskReopened, inList10)], open],
      [
        "перенесена",
        done,
        [closedBefore, event(LATER, moved("new", "l11"), inList10)],
        { ...done, shortId: "new", listId: 11 },
      ],
    ])("задача %s", async (_name, before, events, after) => {
      let current = before;
      const api = setup({
        todoFolders: async () => [FOLDERS[0]!],
        tasks: async (listId) => (current.listId === listId ? [current] : []),
        // Изменение происходит, когда задачи уже прочитаны, а лента ещё нет.
        allEvents: async () => {
          current = after;
          return events;
        },
        eventsSince: async (_folderId, since) => events.filter((item) => item.at >= since),
      });
      const snapshot = await loadAll(api, NOW);
      expect(findUndated(snapshot)).toEqual([]);
      expect(snapshot.tasks).toEqual([after]);
    });

    test("задачи закрываются и тогда, когда лента и изменившийся список уже читаются", async () => {
      const closed = ["a", "b", "c"].map((name, index) =>
        event(LATER + index, taskClosed, { task: name, listId: name === "c" ? 11 : 10 }),
      );
      // Сколько задач закрыто к этому моменту; событие видно в ленте сразу после закрытия.
      let count = 0;
      const read = (listId: number) =>
        ["a", "b", "c"]
          .map((shortId, index) => task({ shortId, listId: shortId === "c" ? 11 : 10, closed: index < count }))
          .filter((item) => item.listId === listId);
      const api = setup({
        todoFolders: async () => [FOLDERS[0]!],
        tasks: vi.fn(async (listId: number) => read(listId)),
        allEvents: async () => {
          // Задача «b» закрыта, когда первая страница ленты уже прочитана.
          count = 2;
          return closed.slice(0, 1);
        },
        eventsSince: vi.fn(async (_folderId: number, since: number) => {
          expect(since).toBeLessThanOrEqual(NOW);
          const events = closed.slice(0, count);
          count = 3;
          return events;
        }),
      });
      const snapshot = await loadAll(api, NOW);
      expect(findUndated(snapshot)).toEqual([]);
      expect(snapshot.events.map((item) => item.id)).toEqual(closed.map((item) => item.id));
      expect(snapshot.tasks.filter((item) => item.closed)).toHaveLength(3);
    });
  });

  test("список, который меняют без остановки, не загружен, но загрузка заканчивается", async () => {
    let id = NOW;
    const change = async (folderId: number) =>
      folderId === 1 ? [event(id++, taskClosed, { task: "t10", listId: 10 })] : [];
    const eventsSince = vi.fn(change);
    const snapshot = await loadAll(setup({ allEvents: change, eventsSince }), NOW);
    expect(snapshot.failedLists).toEqual(["Ремонт"]);
    expect(eventsSince).toHaveBeenCalledTimes(3 * FOLDERS.length);
  });

  test("если новые события папки не загрузились, её списки не загружены", async () => {
    const api = setup({
      allEvents: async (folderId) => (folderId === 1 ? [event(NOW, taskClosed, { task: "t10", listId: 10 })] : []),
      eventsSince: failFor([1], async () => []),
    });
    expect((await loadAll(api, NOW)).failedLists).toEqual(["Покупки", "Ремонт"]);
  });

  test("если изменившийся список не удалось прочитать снова, он не загружен", async () => {
    let reads = 0;
    const api = setup({
      todoFolders: async () => [FOLDERS[0]!],
      tasks: async (listId) => {
        if (listId === 10 && ++reads === 2) {
          throw unavailable();
        }
        return [task({ shortId: `t${listId}`, listId })];
      },
      allEvents: async () => [event(NOW, taskClosed, { task: "t10", listId: 10 })],
      eventsSince: async () => [],
    });
    expect((await loadAll(api, NOW)).failedLists).toEqual(["Ремонт"]);
  });
});

describe.each(loaders)("%s: ошибка всей загрузки", (_name, load) => {
  test("ключ не принят, хотя перечень папок пришёл пустым без ошибки", async () => {
    const folderOrder = async () => {
      throw new ZenkitError("key-rejected", "401");
    };
    expect(await reason(load(setup({ folderOrder, todoFolders: vi.fn(async () => []) })))).toBe("key-rejected");
  });

  test("отказ в ключе важнее более раннего сбоя перечня папок", async () => {
    const folderOrder = async () => {
      await new Promise((resolve) => setTimeout(resolve, 5));
      throw new ZenkitError("key-rejected", "401");
    };
    const todoFolders = async () => {
      throw unavailable();
    };
    expect(await reason(load(setup({ folderOrder, todoFolders })))).toBe("key-rejected");
  });

  test("не загружен перечень папок", async () => {
    const todoFolders = async () => {
      throw new ZenkitError("unexpected", "формат");
    };
    expect(await reason(load(setup({ todoFolders })))).toBe("unexpected");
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
    expect(snapshot.failedLists).toEqual(["folder “Старое”"]);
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
  const snapshot = await loadSince(setup({ todoFolders: async () => [] }), 100, 777);
  expect(snapshot).toMatchObject({ lists: [], events: [], tasks: [], failedLists: [] });
});
