import { afterEach, beforeEach, describe, expect, test, vi } from "vitest";
import { createPriorityStore } from "../../src/loading/priorityStore";
import type { PriorityStore } from "../../src/loading/priorityStore";
import type { Move } from "../../src/priorities/model";
import { createApi } from "../../src/zenkit/api";
import { createHttp } from "../../src/zenkit/http";
import { createFakeZenkit, json, LISTS, priorityUuid } from "../fake/fakeZenkit";
import type { FakeZenkit, Override } from "../fake/fakeZenkit";
import { ids } from "../priorities/builders";

const UUID = "22222222-2222-4222-8222-222222222222";
const ORDER = "t-tile t-food t-contract t-lamp";

let zenkit: FakeZenkit;
let store: PriorityStore;
/** Ответ вместо обычного; меняется по ходу теста. */
let override: Override;
let requests: string[];
let createUuid: ReturnType<typeof vi.fn<() => string>>;
let now: number;

beforeEach(async () => {
  override = () => undefined;
  requests = [];
  now = 100_000_000;
  createUuid = vi.fn(() => UUID);
  zenkit = createFakeZenkit((path, method) => {
    requests.push(`${method} ${path}`);
    return override(path, method);
  });
  store = connect();
  await store.load();
  requests.length = 0;
});

afterEach(() => vi.restoreAllMocks());

function connect(): PriorityStore {
  const http = createHttp({ apiKey: "key", fetch: zenkit.fetch, sleep: async () => undefined });
  return createPriorityStore({ api: createApi(http), clock: () => now, createUuid });
}

const place = (task: string, after: string | null): Move => ({ kind: "place", task, after });
const remove = (task: string): Move => ({ kind: "remove", task });
const queue = () => ids(store.state().queue);
const waiting = () => ids(store.state().waiting);
const settled = () => vi.waitFor(() => expect(store.state().saving).not.toBe("saving"));
const writes = () => requests.filter((request) => !request.startsWith("GET") && !request.endsWith("/users/me/entries"));
const raw = (shortId: string) => zenkit.entries.find((entry) => entry.shortId === shortId)!;
const valueOf = (shortId: string, listId: number) => raw(shortId)[`${priorityUuid(listId)}_number`];
const isWrite = (method: string) => method === "PUT";

/** Zenkit выполняет запись, но ответ не доходит. */
const loseReply = (path: string, method: string, body: object): Response => {
  const listId = Number(/^\/lists\/(\d+)\//.exec(path)![1]);
  if (method === "PUT") {
    Object.assign(raw(path.split("/").at(-1)!), body);
  } else {
    zenkit.elements.get(listId)!.push({ id: 300, resourceRole: null, ...body });
    zenkit.entries.filter((entry) => entry.listId === listId).forEach((entry) => (entry[`${UUID}_number`] = null));
  }
  return json({}, 503);
};
const NEW_FIELD = { uuid: UUID, name: "Cross-list priority", elementcategory: 2, elementData: {} };

describe("загрузка", () => {
  test("очередь и остальные открытые задачи", () => {
    expect(store.state()).toMatchObject({ loading: false, loadError: null, saving: "unchanged", failure: null });
    expect(queue()).toBe(ORDER);
    expect(waiting().split(" ").toSorted()).toEqual([
      "t-coffee",
      "t-door",
      "t-invoice",
      "t-report",
      "t-seeds",
      "t-slides",
    ]);
  });

  test("слушатели узнают о начале и конце, отписанные — нет", async () => {
    const seen: boolean[] = [];
    const unsubscribe = store.subscribe(() => seen.push(store.state().loading));
    await Promise.all([store.load(), store.load()]);
    expect(seen).toEqual([true, false]);
    expect(requests.filter((request) => request === "GET /users/me")).toHaveLength(1);
    unsubscribe();
    await store.load();
    expect(seen).toHaveLength(2);
  });

  test("после ошибки остаются прежние данные", async () => {
    override = () => json({}, 503);
    await store.load();
    expect(store.state()).toMatchObject({ loading: false, loadError: "unavailable" });
    expect(queue()).toBe(ORDER);
    override = () => undefined;
    await store.load();
    expect(store.state().loadError).toBeNull();
  });
});

describe("поля списков", () => {
  const elementReads = () => requests.filter((request) => request.endsWith("/elements"));

  test("обновление читает заново только нечисловое поле", async () => {
    await store.load();
    expect(elementReads()).toEqual(["GET /lists/30/elements"]);
  });

  test("нечисловое поле переименовали: после «Refresh» добавление задачи создаёт поле", async () => {
    zenkit.elements.get(LISTS.garden)!.find(({ uuid }) => uuid === priorityUuid(LISTS.garden))!.name = "Важность";
    await store.load();
    store.move(place("t-seeds", null));
    await settled();
    expect(store.state()).toMatchObject({ saving: "saved", failure: null });
    expect(writes()).toEqual(["POST /lists/30/elements", "PUT /lists/30/entries/t-seeds"]);
  });

  test("после 404 на запись читаются поля этого списка", async () => {
    override = (_path, method) => (isWrite(method) ? json({}, 404) : undefined);
    store.move(place("t-lamp", null));
    await settled();
    expect(elementReads().toSorted()).toEqual(["GET /lists/10/elements", "GET /lists/30/elements"]);
  });

  test("после временного сбоя записи поля остальных списков не читаются", async () => {
    override = (_path, method) => (isWrite(method) ? json({}, 503) : undefined);
    store.move(place("t-lamp", null));
    await settled();
    expect(elementReads()).toEqual(["GET /lists/30/elements"]);
  });
});

describe("сохранение", () => {
  test("новое место видно сразу, до ответа Zenkit", async () => {
    store.move(place("t-lamp", "t-tile"));
    expect(queue()).toBe("t-tile t-lamp t-food t-contract");
    expect(store.state().saving).toBe("saving");
    expect(valueOf("t-lamp", LISTS.shopping)).toBe(4000);
    await settled();
    expect(store.state()).toMatchObject({ saving: "saved", failure: null });
    expect(queue()).toBe("t-tile t-lamp t-food t-contract");
    // Закрытая задача t-gift стоит на 1500, новая — между ней и t-tile.
    expect(valueOf("t-lamp", LISTS.shopping)).toBe(1250);
    expect(writes()).toEqual(["PUT /lists/10/entries/t-lamp"]);
  });

  test("убрать: очищено только значение этой задачи, поле остаётся", async () => {
    store.move(remove("t-contract"));
    expect(queue()).toBe("t-tile t-food t-lamp");
    expect(waiting()).toContain("t-contract");
    await settled();
    expect(valueOf("t-contract", LISTS.contracts)).toBeNull();
    // Это была последняя задача списка в очереди.
    expect(requests).toEqual(["PUT /lists/40/entries/t-contract"]);
    expect(zenkit.elements.get(LISTS.contracts)).toHaveLength(3);
  });

  test("перемещение на своё место ничего не записывает", async () => {
    store.move(place("t-lamp", "t-contract"));
    await settled();
    expect(store.state().saving).toBe("saved");
    expect(requests).toEqual([]);
  });

  test("записи идут по одной, каждая считает место по сохранённому порядку", async () => {
    let running = 0;
    let peak = 0;
    override = (_path, method) => {
      if (isWrite(method)) {
        peak = Math.max(peak, ++running);
        queueMicrotask(() => running--);
      }
      return undefined;
    };
    store.move(place("t-coffee", null));
    store.move(place("t-invoice", "t-coffee"));
    store.move(remove("t-food"));
    store.move(place("t-door", "t-food"));
    expect(queue()).toBe("t-coffee t-invoice t-tile t-contract t-lamp t-door");
    await settled();
    expect(queue()).toBe("t-coffee t-invoice t-tile t-contract t-lamp t-door");
    expect(peak).toBe(1);
    expect(writes()).toHaveLength(4);

    await store.load();
    expect(queue()).toBe("t-coffee t-invoice t-tile t-contract t-lamp t-door");
  });

  test("соседи раздвигаются в своих списках, в том числе закрытая задача", async () => {
    const set = (shortId: string, listId: number, value: number) =>
      (raw(shortId)[`${priorityUuid(listId)}_number`] = value);
    set("t-tile", LISTS.repair, 1);
    set("t-gift", LISTS.shopping, 2);
    set("t-food", LISTS.shopping, 3);
    await store.load();
    requests.length = 0;
    store.move(place("t-lamp", "t-tile"));
    await settled();
    expect(writes()).toEqual([
      "PUT /lists/11/entries/t-tile",
      "PUT /lists/10/entries/t-gift",
      "PUT /lists/10/entries/t-lamp",
    ]);
    // Снова открытая задача возвращается между прежними соседями.
    raw("t-gift")["stage-uuid_categories"] = [1000];
    await store.load();
    expect(queue()).toBe("t-tile t-lamp t-gift t-food t-contract");
  });

  test("во время сохранения данные не загружаются", async () => {
    store.move(place("t-lamp", null));
    await store.load();
    expect(requests).not.toContain("GET /users/me");
    await settled();
  });

  test("перемещение, сделанное во время загрузки, сохраняется после неё", async () => {
    const loading = store.load({ automatic: true });
    store.move(place("t-lamp", null));
    expect(queue()).toBe("t-lamp t-tile t-food t-contract");
    await loading;
    await settled();
    expect(queue()).toBe("t-lamp t-tile t-food t-contract");
    expect(requests.at(-1)).toBe("PUT /lists/10/entries/t-lamp");
  });
});

describe("сбой сохранения", () => {
  const failWrites = (status: number) => {
    override = (_path, method) => (isWrite(method) ? json({}, status) : undefined);
  };

  test("отменены неудавшееся перемещение и все следующие, данные прочитаны заново", async () => {
    override = (path, method) => (isWrite(method) && path.endsWith("t-contract") ? json({}, 503) : undefined);
    store.move(place("t-lamp", null));
    store.move(place("t-contract", null));
    store.move(place("t-door", null));
    store.move(remove("t-food"));
    store.move(remove("t-door"));
    expect(queue()).toBe("t-contract t-lamp t-tile");
    await settled();
    expect(store.state()).toMatchObject({
      saving: "unchanged",
      failure: {
        reason: "unavailable",
        listName: "Договоры",
        titles: [
          "Подписать договор аренды",
          "Починить дверь, которая не закрывается",
          "Продукты на неделю",
        ],
        unread: false,
      },
    });
    // Первое перемещение сохранено, добавленная задача снова без приоритета, убранная — в очереди.
    expect(queue()).toBe("t-lamp t-tile t-food t-contract");
    expect(waiting()).toContain("t-door");
    expect(requests).toContain("POST /users/me/entries");
  });

  test("сбой посередине серии записей не портит порядок остальных задач", async () => {
    raw("t-tile")[`${priorityUuid(LISTS.repair)}_number`] = 1;
    raw("t-gift")[`${priorityUuid(LISTS.shopping)}_number`] = 2;
    raw("t-food")[`${priorityUuid(LISTS.shopping)}_number`] = 3;
    await store.load();
    override = (path, method) => (isWrite(method) && path.endsWith("t-gift") ? json({}, 503) : undefined);
    store.move(place("t-lamp", "t-tile"));
    await settled();
    expect(store.state().failure).toMatchObject({ reason: "unavailable", titles: ["Лампочки для кухни"] });
    expect(valueOf("t-tile", LISTS.repair)).toBeLessThan(1);
    expect(queue()).toBe("t-tile t-food t-contract t-lamp");
  });

  test("ответ не пришёл, а запись выполнена: сбоя нет, следующие перемещения выполнены", async () => {
    let lost = 0;
    override = (path, method) =>
      isWrite(method) && path.endsWith("t-lamp") && lost++ < 3
        ? loseReply(path, method, { [`${priorityUuid(LISTS.shopping)}_number`]: 0 })
        : undefined;
    store.move(place("t-lamp", null));
    store.move(remove("t-food"));
    await settled();
    expect(lost).toBe(3);
    expect(store.state()).toMatchObject({ saving: "saved", failure: null });
    expect(queue()).toBe("t-lamp t-tile t-contract");
    expect(valueOf("t-food", LISTS.shopping)).toBeNull();
  });

  test("то же, когда задачу убирают", async () => {
    override = (path, method) =>
      isWrite(method) ? loseReply(path, method, { [`${priorityUuid(LISTS.shopping)}_number`]: null }) : undefined;
    store.move(remove("t-lamp"));
    await settled();
    expect(store.state()).toMatchObject({ saving: "saved", failure: null });
    expect(waiting()).toContain("t-lamp");
  });

  describe("последней записана не сама задача, а сосед, которого понадобилось сдвинуть", () => {
    const priority = (shortId: string, listId: number, value: number | null) =>
      (raw(shortId)[`${priorityUuid(listId)}_number`] = value);

    beforeEach(async () => {
      priority("t-tile", LISTS.repair, 1000);
      priority("t-food", LISTS.shopping, 1001);
      priority("t-lamp", LISTS.shopping, 2000);
      priority("t-gift", LISTS.shopping, null);
      priority("t-contract", LISTS.contracts, null);
      await store.load();
      requests.length = 0;
    });

    test("запись выполнена, ответ не пришёл: перемещение сохранено", async () => {
      override = (path, method) =>
        isWrite(method) ? loseReply(path, method, { [`${priorityUuid(LISTS.shopping)}_number`]: 3000 }) : undefined;
      store.move(place("t-lamp", "t-tile"));
      await settled();
      expect(new Set(writes())).toEqual(new Set(["PUT /lists/10/entries/t-food"]));
      expect(store.state()).toMatchObject({ saving: "saved", failure: null });
      expect(queue()).toBe("t-tile t-lamp t-food");
    });

    test("запись не выполнена: сбой", async () => {
      override = (_path, method) => (isWrite(method) ? json({}, 503) : undefined);
      store.move(place("t-lamp", "t-tile"));
      await settled();
      expect(store.state().failure).toMatchObject({ reason: "unavailable", unread: false });
      expect(queue()).toBe("t-tile t-food t-lamp");
    });

    test("список соседа после этого не загрузился: выполнена ли запись, неизвестно", async () => {
      priority("t-contract", LISTS.contracts, 1001);
      priority("t-food", LISTS.shopping, null);
      await store.load();
      override = (path, method) =>
        isWrite(method)
          ? json({}, 503)
          : /^\/(users\/me\/entries|lists\/40\/entries\/filter)$/.test(path)
            ? json({}, 404)
            : undefined;
      store.move(place("t-lamp", "t-tile"));
      await settled();
      expect(store.state().failure).toMatchObject({ listName: "Договоры", unread: true });
    });
  });

  test("прочитать заново тоже не удалось: остаются подтверждённые значения", async () => {
    override = () => json({}, 503);
    store.move(place("t-lamp", null));
    await settled();
    expect(store.state()).toMatchObject({ failure: { reason: "unavailable", unread: true }, loadError: null });
    expect(queue()).toBe(ORDER);
  });

  test("ключ больше не принимается", async () => {
    override = () => json({}, 401);
    store.move(place("t-lamp", null));
    await settled();
    expect(store.state().loadError).toBe("key-rejected");
  });

  test("нет интернета", async () => {
    vi.spyOn(navigator, "onLine", "get").mockReturnValue(false);
    override = () => Promise.reject(new TypeError("Failed to fetch"));
    store.move(place("t-lamp", null));
    await settled();
    expect(store.state().failure).toMatchObject({ reason: "offline", unread: true });
  });

  test("список нельзя изменять", async () => {
    failWrites(403);
    store.move(remove("t-contract"));
    await settled();
    expect(store.state().failure).toMatchObject({ reason: "forbidden", listName: "Договоры", unread: false });
    expect(queue()).toBe(ORDER);
  });

  test.each([
    [403, "forbidden"],
    [503, "unavailable"],
  ])("сбой %i на соседней задаче, хотя у перемещаемой уже подходящее значение", async (status, reason) => {
    // Между t-coffee и t-contract места нет: t-contract должна получить 5000, а t-lamp — свои же 4000.
    raw("t-coffee")[`${priorityUuid(LISTS.shopping)}_number`] = 3000;
    await store.load();
    failWrites(status);
    requests.length = 0;
    store.move(place("t-lamp", "t-coffee"));
    await settled();
    expect(new Set(writes())).toEqual(new Set(["PUT /lists/40/entries/t-contract"]));
    expect(store.state().failure).toMatchObject({ reason, listName: "Договоры", titles: ["Лампочки для кухни"] });
    expect(queue()).toBe("t-tile t-food t-coffee t-contract t-lamp");
  });

  test("задачу закрыли, удалили или перенесли", async () => {
    zenkit.entries.splice(zenkit.entries.indexOf(raw("t-lamp")), 1);
    store.move(place("t-lamp", null));
    await settled();
    expect(store.state().failure).toMatchObject({ reason: "gone", titles: ["Лампочки для кухни"], unread: false });
    expect(queue()).toBe("t-tile t-food t-contract");
  });

  test("404, а список задачи после этого не загрузился: причина записи", async () => {
    zenkit.entries.splice(zenkit.entries.indexOf(raw("t-lamp")), 1);
    override = (path) => (path === "/lists/10/elements" ? json({}, 404) : undefined);
    store.move(place("t-lamp", null));
    await settled();
    expect(store.state().failure).toMatchObject({ reason: "rejected", unread: true });
  });

  test("задача исчезла при обновлении, пока её тянули", async () => {
    zenkit.entries.splice(zenkit.entries.indexOf(raw("t-lamp")), 1);
    await store.load();
    store.move(place("t-lamp", null));
    await settled();
    expect(store.state().failure).toMatchObject({ reason: "gone", titles: ["Лампочки для кухни"] });
  });

  test("Zenkit записал другое значение", async () => {
    override = (_path, method) => (isWrite(method) ? json({}) : undefined);
    store.move(place("t-lamp", null));
    await settled();
    expect(store.state().failure).toMatchObject({ reason: "unexpected" });
  });

  describe("сведения о сбое", () => {
    beforeEach(async () => {
      failWrites(503);
      store.move(place("t-lamp", null));
      await settled();
      expect(store.state().failure).not.toBeNull();
      override = () => undefined;
    });

    test("убирает новое перемещение", async () => {
      store.move(place("t-lamp", null));
      expect(store.state().failure).toBeNull();
      await settled();
      expect(store.state().saving).toBe("saved");
    });

    test("убирает «Refresh»", async () => {
      await store.load();
      expect(store.state().failure).toBeNull();
    });

    test("убирает dismissFailure, и о сохранении портал не сообщает", () => {
      store.dismissFailure();
      expect(store.state()).toMatchObject({ failure: null, saving: "unchanged" });
    });

    test("автоматическое обновление их оставляет", async () => {
      await store.load({ automatic: true });
      expect(store.state().failure).not.toBeNull();
    });
  });
});

describe("создание поля", () => {
  const CREATE = `POST /lists/${LISTS.project}/elements`;
  const created = () => requests.filter((request) => request === CREATE).length;
  const priorityFields = () =>
    zenkit.elements.get(LISTS.project)!.filter(({ name }) => name === "Cross-list priority").length;

  test("поле прочитано заново, создано, и значение записано", async () => {
    store.move(place("t-report", "t-tile"));
    expect(queue()).toBe("t-tile t-report t-food t-contract t-lamp");
    await settled();
    expect(store.state()).toMatchObject({ saving: "saved", failure: null });
    expect(requests).toEqual([
      "GET /lists/20/elements",
      CREATE,
      "PUT /lists/20/entries/t-report",
    ]);
    expect(raw("t-report")[`${UUID}_number`]).toBe(1250);
  });

  test("поле уже создали на другом устройстве: второе не создаётся", async () => {
    const other = connect();
    await other.load();
    other.move(place("t-slides", null));
    await vi.waitFor(() => expect(other.state().saving).toBe("saved"));
    requests.length = 0;

    store.move(place("t-report", null));
    await settled();
    expect(store.state().saving).toBe("saved");
    expect(created()).toBe(0);
    expect(priorityFields()).toBe(1);
  });

  test("ответ на создание не пришёл, а поле есть: перемещение сохранено", async () => {
    override = (path, method) =>
      `${method} ${path}` === CREATE ? loseReply(path, method, NEW_FIELD) : undefined;
    store.move(place("t-report", null));
    await settled();
    expect(store.state()).toMatchObject({ saving: "saved", failure: null });
    expect(created()).toBe(1);
    expect(priorityFields()).toBe(1);
  });

  test("поля после сбоя нет: запрос не отправлен второй раз, следующее добавление читает поля сначала", async () => {
    override = (path, method) => (`${method} ${path}` === CREATE ? json({}, 429) : undefined);
    store.move(place("t-report", null));
    await settled();
    expect(created()).toBe(1);
    expect(store.state().failure).toMatchObject({ reason: "unavailable", listName: "Проект" });
    expect(waiting()).toContain("t-report");

    override = () => undefined;
    requests.length = 0;
    store.move(place("t-report", null));
    await settled();
    expect(requests.slice(0, 2)).toEqual(["GET /lists/20/elements", CREATE]);
    expect(store.state().saving).toBe("saved");
  });

  test("добавлять поля в список нельзя", async () => {
    override = (path, method) => (`${method} ${path}` === CREATE ? json({}, 403) : undefined);
    store.move(place("t-report", null));
    await settled();
    expect(store.state().failure).toMatchObject({ reason: "forbidden", listName: "Проект" });
  });

  test("поле не числовое: ничего не записано", async () => {
    store.move(place("t-seeds", null));
    await settled();
    expect(store.state().failure).toEqual({
      reason: "wrong-type",
      listName: "Огород",
      titles: ["Заказать семена"],
      unread: false,
    });
    expect(writes()).toEqual([]);
    expect(waiting()).toContain("t-seeds");
  });

  test("то, что поле не числовое, выяснилось только перед созданием", async () => {
    zenkit.elements.get(LISTS.project)!.push({ ...NEW_FIELD, id: 300, elementcategory: 1 });
    store.move(place("t-report", null));
    await settled();
    expect(store.state().failure).toMatchObject({ reason: "wrong-type", listName: "Проект" });
    expect(writes()).toEqual([]);
  });

  test("две задачи одного списка подряд создают одно поле", async () => {
    store.move(place("t-report", null));
    store.move(place("t-slides", "t-report"));
    await settled();
    expect(queue()).toBe(`t-report t-slides ${ORDER}`);
    expect(created()).toBe(1);
    expect(createUuid).toHaveBeenCalledOnce();
  });
});

test("после закрытия слушатели не вызываются, следующие записи не отправляются", async () => {
  const listener = vi.fn();
  store.subscribe(listener);
  store.move(place("t-lamp", null));
  store.move(place("t-food", null));
  listener.mockClear();
  store.close();
  await new Promise((resolve) => setTimeout(resolve, 20));
  store.move(place("t-contract", null));
  await store.load();
  expect(listener).not.toHaveBeenCalled();
  expect(writes()).toEqual(["PUT /lists/10/entries/t-lamp"]);
});
