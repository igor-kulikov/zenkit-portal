import { describe, expect, test, vi } from "vitest";
import { createApi } from "../../src/zenkit/api";
import type { Http } from "../../src/zenkit/http";
import elements from "../fixtures/elements.json";

const DAY = Date.UTC(2026, 11, 25);

/** `http`, который отдаёт ответы по очереди для каждого адреса без параметров. */
function setup(replies: Record<string, unknown[]>) {
  const next = async (path: string) => {
    const queue = replies[path.split("?")[0]!];
    if (queue === undefined || queue.length === 0) {
      throw new Error(`лишний запрос ${path}`);
    }
    return queue.shift();
  };
  const http = {
    get: vi.fn(next),
    post: vi.fn((path: string, _body: unknown) => next(path)),
    put: vi.fn((path: string, _body: unknown) => next(path)),
    checkKey: vi.fn(async () => undefined),
    folderOrder: vi.fn(async (): Promise<number[] | null> => [2, 1]),
  } satisfies Http;
  return { http, api: createApi(http) };
}

const activity = (id: number, at: number) => ({
  id,
  type: 2,
  created_at: new Date(at).toISOString(),
  listId: 10,
  listEntryShortId: "t",
  changedData: { categories: { valueFromIsDone: false, valueToIsDone: true } },
});
const page = (thereAreMoreResults: boolean, ...activities: unknown[]) => ({ thereAreMoreResults, activities });
const entry = (shortId: string, done = false) => ({
  shortId,
  listId: 10,
  displayString: shortId,
  "stage-uuid_categories": done ? [1001] : [1000],
  checklists: [],
});

describe("задачи", () => {
  const fullPage = (from: number) => Array.from({ length: 250 }, (_, i) => entry(`t${from + i}`));

  test("закрытость определяется по полям списка, неполная страница — последняя", async () => {
    const { http, api } = setup({
      "/lists/10/elements": [elements],
      "/lists/10/entries/filter": [[entry("a", true), entry("b")]],
    });

    const tasks = await api.tasks(10);

    expect(tasks.map((task) => [task.shortId, task.closed])).toEqual([["a", true], ["b", false]]);
    expect(http.post.mock.calls).toEqual([
      ["/lists/10/entries/filter", { filter: {}, limit: 250, skip: 0, allowDeprecated: false }],
    ]);
  });

  test("после полной страницы запрашивается следующая, даже если она окажется пустой", async () => {
    const { http, api } = setup({
      "/lists/10/elements": [elements],
      "/lists/10/entries/filter": [fullPage(0), fullPage(250), []],
    });
    expect(await api.tasks(10)).toHaveLength(500);
    expect(http.post.mock.calls.map((call) => (call[1] as { skip: number }).skip)).toEqual([0, 250, 500]);
  });

  test("задача, пришедшая на двух страницах, остаётся одна", async () => {
    const { api } = setup({
      "/lists/10/elements": [elements],
      "/lists/10/entries/filter": [fullPage(0), [entry("t249"), entry("c")]],
    });
    expect(await api.tasks(10)).toHaveLength(251);
  });

  test("ответ не массив", async () => {
    const { api } = setup({ "/lists/10/elements": [elements], "/lists/10/entries/filter": [{}] });
    await expect(api.tasks(10)).rejects.toMatchObject({ reason: "unexpected" });
  });
});

describe("лента", () => {
  const FEED = "/workspaces/1/activities";

  test("для отчёта — 20 событий, затем по 200, до события раньше начала периода", async () => {
    const { http, api } = setup({
      [FEED]: [
        page(true, activity(9, DAY + 9), activity(8, DAY + 8)),
        page(true, activity(7, DAY), activity(6, DAY - 1)),
      ],
    });

    const events = await api.eventsSince(1, DAY);

    expect(events.map((event) => event.id)).toEqual([9, 8, 7]);
    expect(http.get.mock.calls.map((call) => call[0])).toEqual([
      `${FEED}?limit=20&skip=0`,
      `${FEED}?limit=200&skip=2`,
    ]);
  });

  test("событие ровно в начале периода не останавливает загрузку", async () => {
    const { http, api } = setup({ [FEED]: [page(true, activity(9, DAY)), page(false, activity(8, DAY))] });
    expect(await api.eventsSince(1, DAY)).toHaveLength(2);
    expect(http.get).toHaveBeenCalledTimes(2);
  });

  test("для остановки годится и событие, которое портал пропускает", async () => {
    const { http, api } = setup({ [FEED]: [page(true, { ...activity(9, DAY - 1), type: 99 })] });
    expect(await api.eventsSince(1, DAY)).toEqual([]);
    expect(http.get).toHaveBeenCalledOnce();
  });

  test("вся история — по 500 событий, пока есть следующие", async () => {
    const { http, api } = setup({
      [FEED]: [page(true, activity(9, DAY), activity(8, 5)), page(false, activity(7, 1))],
    });
    expect((await api.allEvents(1)).map((event) => event.id)).toEqual([9, 8, 7]);
    expect(http.get.mock.calls.map((call) => call[0])).toEqual([
      `${FEED}?limit=500&skip=0`,
      `${FEED}?limit=500&skip=2`,
    ]);
  });

  test("события, пришедшие на двух страницах, не повторяются", async () => {
    const { api } = setup({
      [FEED]: [page(true, activity(9, DAY), activity(8, DAY)), page(false, activity(8, DAY), activity(7, DAY))],
    });
    expect((await api.allEvents(1)).map((event) => event.id)).toEqual([9, 8, 7]);
  });

  test("пустая страница завершает загрузку, даже если обещаны следующие", async () => {
    const { http, api } = setup({ [FEED]: [page(true)] });
    expect(await api.allEvents(1)).toEqual([]);
    expect(http.get).toHaveBeenCalledOnce();
  });
});

test("папки и проверка ключа", async () => {
  const { http, api } = setup({ "/users/me/workspacesWithLists": [[{ id: 1, name: "Дом", lists: [] }]] });
  await expect(api.folders()).resolves.toEqual([{ id: 1, name: "Дом", lists: [] }]);
  await api.checkKey();
  expect(http.checkKey).toHaveBeenCalledOnce();
});
