import { describe, expect, test, vi } from "vitest";
import { loadPriorities } from "../../src/loading/priorities";
import { buildQueue } from "../../src/priorities/queue";
import { createApi } from "../../src/zenkit/api";
import type { PriorityApi } from "../../src/zenkit/api";
import { ZenkitError } from "../../src/zenkit/errors";
import { createHttp } from "../../src/zenkit/http";
import { createFakeZenkit, json, LISTS, WRONG_KEY } from "../fake/fakeZenkit";
import type { Override } from "../fake/fakeZenkit";
import { ids } from "../priorities/builders";

const NOW = 100_000_000;

/** Вымышленный Zenkit и клиент к нему; `requests` — отправленные запросы. */
function setup(override: Override = () => undefined, apiKey = "key") {
  const requests: string[] = [];
  const zenkit = createFakeZenkit((path, method) => {
    requests.push(`${method} ${path}`);
    return override(path, method);
  });
  const api: PriorityApi = createApi(createHttp({ apiKey, fetch: zenkit.fetch, sleep: async () => undefined }));
  return { zenkit, api, requests };
}

const reason = (promise: Promise<unknown>) =>
  promise.then(
    () => "загружено",
    (error: unknown) => (error as ZenkitError).reason,
  );

const fail = (pattern: RegExp, status = 404): Override => (path) => (pattern.test(path) ? json({}, status) : undefined);

describe("загрузка", () => {
  test("очередь, закрытые задачи, папки и поля", async () => {
    const { api } = setup();
    const snapshot = await loadPriorities(api, NOW);

    expect(ids(buildQueue(snapshot.tasks))).toBe("t-tile t-food t-contract t-lamp");
    expect(ids(snapshot.closedTasks)).toBe("t-gift");
    expect(snapshot).toMatchObject({ folderOrder: [2, 1], failedLists: [], loadedAt: NOW });
    expect(snapshot.folders).toHaveLength(6);
    expect(snapshot.lists.map(({ id }) => id)).toEqual([11, 10, 20, 30, 40]);
    expect([...snapshot.fields].map(([id, { priority }]) => [id, priority])).toEqual([
      [11, expect.any(String)],
      [10, expect.any(String)],
      [20, null],
      [30, "wrong-type"],
      [40, expect.any(String)],
    ]);
    expect(snapshot.fields.get(LISTS.project)?.loadedAt).toBe(NOW);
  });

  test("первая загрузка: 3 запроса и по одному на список", async () => {
    const { api, requests } = setup();
    await loadPriorities(api, NOW);
    expect(requests.toSorted()).toEqual([
      "GET /lists/10/elements",
      "GET /lists/11/elements",
      "GET /lists/20/elements",
      "GET /lists/30/elements",
      "GET /lists/40/elements",
      "GET /users/me",
      "GET /users/me/workspacesWithLists",
      "POST /users/me/entries",
    ]);
  });

  test("списков нет", async () => {
    const { zenkit, api, requests } = setup();
    zenkit.folders.length = 0;
    await expect(loadPriorities(api, NOW)).resolves.toMatchObject({ lists: [], tasks: [], failedLists: [] });
    expect(requests).toHaveLength(2);
  });

  test("личного порядка папок нет", async () => {
    const { zenkit, api } = setup();
    zenkit.folderOrder = null;
    await expect(loadPriorities(api, NOW)).resolves.toMatchObject({ folderOrder: null, failedLists: [] });
  });
});

describe("сбои", () => {
  test("неверный ключ: перечень папок пуст, но без ошибки", async () => {
    const { api, requests } = setup(undefined, WRONG_KEY);
    expect(await reason(loadPriorities(api, NOW))).toBe("key-rejected");
    expect(requests).toHaveLength(2);
  });

  test("ошибка ключа важнее ошибки папок", async () => {
    const { api } = setup(fail(/workspacesWithLists/, 503), WRONG_KEY);
    expect(await reason(loadPriorities(api, NOW))).toBe("key-rejected");
  });

  test("список, поля которого не прочитаны, не загружен, и его задач нет", async () => {
    const { api } = setup(fail(/^\/lists\/(11|40)\/elements/));
    const snapshot = await loadPriorities(api, NOW);
    expect(snapshot.failedLists).toEqual(["Договоры", "Ремонт"]);
    expect(ids(buildQueue(snapshot.tasks))).toBe("t-food t-lamp");
    expect(snapshot.fields.has(LISTS.repair)).toBe(false);
    expect(snapshot.lists).toHaveLength(5);
  });

  test("задача с неожиданными данными не мешает остальным спискам", async () => {
    const { zenkit, api } = setup();
    zenkit.entries.find(({ shortId }) => shortId === "t-contract")!.sortOrder = null;
    const snapshot = await loadPriorities(api, NOW);
    expect(snapshot.failedLists).toEqual(["Договоры"]);
    expect(ids(buildQueue(snapshot.tasks))).toBe("t-tile t-food t-lamp");
  });

  test("не загрузился ни один список", async () => {
    const { api } = setup(fail(/elements/));
    expect(await reason(loadPriorities(api, NOW))).toBe("rejected");
  });

  test("ошибка в коде портала не выдаётся за незагруженный список", async () => {
    const { api } = setup();
    const broken = { ...api, listFields: vi.fn(async () => Promise.reject(new TypeError("ошибка в коде"))) };
    await expect(loadPriorities(broken, NOW)).rejects.toThrow(TypeError);
  });
});
