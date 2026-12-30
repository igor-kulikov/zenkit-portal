import { describe, expect, test, vi } from "vitest";
import { loadPriorities } from "../../src/loading/priorities";
import { buildQueue } from "../../src/priorities/queue";
import { createApi } from "../../src/zenkit/api";
import type { PriorityApi } from "../../src/zenkit/api";
import { ZenkitError } from "../../src/zenkit/errors";
import { createHttp } from "../../src/zenkit/http";
import { createFakeZenkit, json, LISTS, priorityUuid, WRONG_KEY } from "../fake/fakeZenkit";
import type { Override } from "../fake/fakeZenkit";
import elements from "../fixtures/elements.json";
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

describe("поля списков хранятся в памяти", () => {
  const MINUTE = 60_000;
  const elementReads = (requests: string[]) => requests.filter((request) => request.endsWith("/elements"));

  /** Первая загрузка выполнена; `again` загружает снова и возвращает данные вместе с прочитанными полями. */
  async function loaded(override?: Override) {
    const { zenkit, api, requests } = setup(override);
    let last = await loadPriorities(api, NOW);
    return {
      zenkit,
      first: last,
      async again(now = NOW + MINUTE) {
        requests.length = 0;
        last = await loadPriorities(api, now, last.fields);
        return { snapshot: last, reads: elementReads(requests), total: requests.length };
      },
    };
  }
  const entriesOf = (zenkit: { entries: Record<string, unknown>[] }, listId: number) =>
    zenkit.entries.filter((entry) => entry.listId === listId);
  const NEW_UUID = "33333333-3333-4333-8333-333333333333";

  test("обновление без изменений: 3 запроса и по одному на список с нечисловым полем", async () => {
    const { first, again } = await loaded();
    const { snapshot, reads, total } = await again();
    expect(reads).toEqual(["GET /lists/30/elements"]);
    expect(total).toBe(4);
    expect(snapshot).toEqual({
      ...first,
      loadedAt: NOW + MINUTE,
      fields: new Map(first.fields).set(LISTS.garden, { ...first.fields.get(LISTS.garden)!, loadedAt: NOW + MINUTE }),
    });
  });

  test("через 60 минут поля читаются заново", async () => {
    const { again } = await loaded();
    expect((await again(NOW + 60 * MINUTE)).reads).toHaveLength(1);
    // Поля прочитаны час назад и ещё на миллисекунду раньше.
    const late = await again(NOW + 60 * MINUTE + 1);
    expect(late.reads).toHaveLength(5);
    expect(late.snapshot.fields.get(LISTS.shopping)?.loadedAt).toBe(NOW + 60 * MINUTE + 1);
  });

  test("нет ключа этапа: поля этого списка прочитаны заново", async () => {
    const { zenkit, again } = await loaded();
    const stage = zenkit.elements.get(LISTS.repair)!.find(({ resourceRole }) => resourceRole === "stage")!;
    stage.uuid = "new-stage-uuid";
    for (const entry of entriesOf(zenkit, LISTS.repair)) {
      entry["new-stage-uuid_categories"] = entry["stage-uuid_categories"];
      delete entry["stage-uuid_categories"];
    }
    const { snapshot, reads } = await again();
    expect(reads.toSorted()).toEqual(["GET /lists/11/elements", "GET /lists/30/elements"]);
    expect(snapshot.failedLists).toEqual([]);
    expect(ids(buildQueue(snapshot.tasks))).toBe("t-tile t-food t-contract t-lamp");
  });

  test("поле приоритета удалили в Zenkit", async () => {
    const { zenkit, again } = await loaded();
    const field = priorityUuid(LISTS.repair);
    zenkit.elements.set(LISTS.repair, zenkit.elements.get(LISTS.repair)!.filter(({ uuid }) => uuid !== field));
    entriesOf(zenkit, LISTS.repair).forEach((entry) => delete entry[`${field}_number`]);
    const { snapshot, reads } = await again();
    expect(reads).toContain("GET /lists/11/elements");
    expect(snapshot.fields.get(LISTS.repair)?.priority).toBeNull();
    expect(ids(buildQueue(snapshot.tasks))).toBe("t-food t-contract t-lamp");
  });

  test("поле приоритета создали в Zenkit", async () => {
    const { zenkit, again } = await loaded();
    zenkit.elements
      .get(LISTS.project)!
      .push({ id: 300, uuid: NEW_UUID, name: "Cross-list priority", resourceRole: null, elementcategory: 2, elementData: {} });
    entriesOf(zenkit, LISTS.project).forEach((entry) => (entry[`${NEW_UUID}_number`] = 500));
    const { snapshot } = await again();
    expect(snapshot.fields.get(LISTS.project)?.priority).toBe(NEW_UUID);
    expect(ids(buildQueue(snapshot.tasks))).toMatch(/^t-(report|slides) t-(report|slides) t-tile /);
  });

  test("нечисловое поле переименовали: видно сразу, хотя задачи прежние", async () => {
    const { zenkit, again } = await loaded();
    zenkit.elements.get(LISTS.garden)!.find(({ uuid }) => uuid === priorityUuid(LISTS.garden))!.name = "Важность";
    expect((await again()).snapshot.fields.get(LISTS.garden)?.priority).toBeNull();
    expect((await again()).reads).toEqual([]);
  });

  test("в списке появился новый этап «готово»", async () => {
    const { zenkit, again } = await loaded();
    const stage = zenkit.elements.get(LISTS.repair)!.find(({ resourceRole }) => resourceRole === "stage")!;
    (stage.elementData as { predefinedCategories: object[] }).predefinedCategories.push({ id: 7, resourceRole: "done" });
    zenkit.entries.find(({ shortId }) => shortId === "t-tile")!["stage-uuid_categories"] = [7];
    const { snapshot, reads } = await again();
    expect(reads).toContain("GET /lists/11/elements");
    expect(ids(buildQueue(snapshot.tasks))).toBe("t-food t-contract t-lamp");
    expect(snapshot.closedTasks.map(({ shortId }) => shortId)).toContain("t-tile");
    expect((await again()).reads).toEqual(["GET /lists/30/elements"]);
  });

  test("этап задачи удалили: поля перечитаны один раз, список загружен", async () => {
    const { zenkit, again } = await loaded();
    zenkit.entries.find(({ shortId }) => shortId === "t-tile")!["stage-uuid_categories"] = [7];
    const { snapshot, reads } = await again();
    expect(reads.filter((request) => request.includes("/11/"))).toHaveLength(1);
    expect(snapshot.failedLists).toEqual([]);
    expect(ids(buildQueue(snapshot.tasks))).toBe("t-tile t-food t-contract t-lamp");
    expect((await again()).reads).toEqual(["GET /lists/30/elements"]);
  });

  test("проверить новый этап не удалось: список загружен по прежним полям, проверит следующая загрузка", async () => {
    let broken = false;
    const { zenkit, again } = await loaded((path) =>
      broken && path === "/lists/11/elements" ? json({}, 503) : undefined,
    );
    zenkit.entries.find(({ shortId }) => shortId === "t-tile")!["stage-uuid_categories"] = [7];
    broken = true;
    const { snapshot } = await again();
    expect(snapshot.failedLists).toEqual([]);
    expect(ids(buildQueue(snapshot.tasks))).toBe("t-tile t-food t-contract t-lamp");
    broken = false;
    expect((await again()).reads).toContain("GET /lists/11/elements");
  });

  test("поля не сходятся и после перечитывания: список не загружен, повтор один", async () => {
    const { zenkit, again } = await loaded();
    entriesOf(zenkit, LISTS.repair).forEach((entry) => (entry[`${NEW_UUID}_number`] = 1));
    const { snapshot, reads } = await again();
    expect(reads.filter((request) => request.includes("/11/"))).toHaveLength(1);
    expect(snapshot.failedLists).toEqual(["Ремонт"]);
    expect(snapshot.fields.has(LISTS.repair)).toBe(false);
  });

  test("поля создали между чтением полей и задач: первая загрузка их перечитывает", async () => {
    let reads = 0;
    const { zenkit, api } = setup((path) => {
      if (path === "/lists/20/elements" && reads++ === 0) {
        return json(elements);
      }
      return undefined;
    });
    zenkit.elements
      .get(LISTS.project)!
      .push({ id: 300, uuid: NEW_UUID, name: "Cross-list priority", resourceRole: null, elementcategory: 2, elementData: {} });
    entriesOf(zenkit, LISTS.project).forEach((entry) => (entry[`${NEW_UUID}_number`] = null));
    const snapshot = await loadPriorities(api, NOW);
    expect(reads).toBe(2);
    expect(snapshot.failedLists).toEqual([]);
    expect(snapshot.fields.get(LISTS.project)?.priority).toBe(NEW_UUID);
  });
});

describe("задачи по спискам, если одним запросом прочитать не удалось", () => {
  const ALL = "/users/me/entries";
  const perList = (requests: string[]) => requests.filter((request) => request.endsWith("/entries/filter"));

  test.each<[string, () => Response]>([
    ["400", () => json({}, 400)],
    ["403", () => json({}, 403)],
    ["404", () => json({}, 404)],
    ["ответ другого вида", () => json([])],
    ["задача без списка", () => json({ listEntries: [{ shortId: "t" }], thereAreMoreResults: false })],
  ])("%s", async (_name, reply) => {
    const { api, requests } = setup((path) => (path === ALL ? reply() : undefined));
    const expected = await loadPriorities(setup().api, NOW);
    const snapshot = await loadPriorities(api, NOW);
    expect(perList(requests)).toHaveLength(5);
    expect(ids(buildQueue(snapshot.tasks))).toBe(ids(buildQueue(expected.tasks)));
    expect(snapshot.tasks).toHaveLength(expected.tasks.length);
    expect(snapshot.closedTasks).toEqual(expected.closedTasks);
    expect(snapshot.failedLists).toEqual([]);
  });

  test("один недоступный список не мешает остальным", async () => {
    const { api } = setup(fail(/^\/(users\/me\/entries|lists\/11\/entries\/filter)$/));
    const snapshot = await loadPriorities(api, NOW);
    expect(snapshot.failedLists).toEqual(["Ремонт"]);
    expect(ids(buildQueue(snapshot.tasks))).toBe("t-food t-contract t-lamp");
  });

  test.each([
    [429, "unavailable"],
    [500, "unavailable"],
    [503, "unavailable"],
  ])("%s — ошибка всей загрузки", async (status, expected) => {
    const { api, requests } = setup(fail(/^\/users\/me\/entries$/, status));
    expect(await reason(loadPriorities(api, NOW))).toBe(expected);
    expect(perList(requests)).toEqual([]);
  });

  test("Zenkit перестал отвечать во время чтения по спискам: ошибка всей загрузки", async () => {
    const { api } = setup((path) => {
      if (path === ALL) {
        return json({}, 400);
      }
      return path === "/lists/11/entries/filter" ? json({}, 503) : undefined;
    });
    expect(await reason(loadPriorities(api, NOW))).toBe("unavailable");
  });

  test("нет связи — ошибка всей загрузки, даже если не прочитаны и поля", async () => {
    vi.spyOn(navigator, "onLine", "get").mockReturnValue(false);
    const { api, requests } = setup((path) => {
      if (path === ALL) {
        throw new TypeError("Failed to fetch");
      }
      return fail(/\/elements$/)(path, "GET");
    });
    expect(await reason(loadPriorities(api, NOW))).toBe("offline");
    expect(perList(requests)).toEqual([]);
    vi.restoreAllMocks();
  });
});
