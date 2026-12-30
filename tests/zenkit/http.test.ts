import { afterEach, describe, expect, test, vi } from "vitest";
import { ZenkitError } from "../../src/zenkit/errors";
import { createHttp } from "../../src/zenkit/http";
import type { Http } from "../../src/zenkit/http";
import { createScheduler } from "../../src/zenkit/scheduler";

const KEY = "secret-key-123";
const FOLDERS = "/users/me/workspacesWithLists";

type Reply = Response | Error;

function setup(...replies: Reply[]) {
  const fetch = vi.fn<typeof globalThis.fetch>(async () => {
    const reply = replies.length > 1 ? replies.shift() : replies[0];
    if (reply === undefined || reply instanceof Error) {
      throw reply ?? new Error("нет ответа");
    }
    return reply.clone();
  });
  const sleep = vi.fn(async (_ms: number) => undefined);
  return { fetch, sleep, http: createHttp({ apiKey: KEY, fetch, sleep }) };
}

const json = (value: unknown, status = 200) => new Response(JSON.stringify(value), { status });
const status = (code: number) => new Response("{}", { status: code });

async function failure(promise: Promise<unknown>): Promise<ZenkitError> {
  const error = await promise.then(
    () => undefined,
    (reason: unknown) => reason,
  );
  expect(error).toBeInstanceOf(ZenkitError);
  return error as ZenkitError;
}

afterEach(() => {
  vi.useRealTimers();
  vi.restoreAllMocks();
});

describe("запрос", () => {
  test("GET отправляется с ключом, без cookie, кэша браузера и переадресации", async () => {
    const { http, fetch } = setup(json([1]));

    await expect(http.get(FOLDERS)).resolves.toEqual([1]);

    const [url, init] = fetch.mock.calls[0]!;
    expect(url).toBe("https://base.zenkit.com/api/v1/users/me/workspacesWithLists");
    expect(init).toMatchObject({ method: "GET", credentials: "omit", cache: "no-store", redirect: "error" });
    expect(new Headers(init?.headers).get("Zenkit-API-Key")).toBe(KEY);
    expect(init?.body).toBeUndefined();
  });

  test("POST отправляет тело как JSON", async () => {
    const { http, fetch } = setup(json([]));

    await http.post("/lists/10/entries/filter", { limit: 500 });

    const init = fetch.mock.calls[0]![1];
    expect(init?.method).toBe("POST");
    expect(init?.body).toBe('{"limit":500}');
    expect(new Headers(init?.headers).get("Content-Type")).toBe("application/json");
  });
});

describe("белый список", () => {
  test.each([
    ["GET", FOLDERS],
    ["GET", "/lists/10/elements"],
    ["GET", "/workspaces/1/activities?limit=20&skip=0"],
    ["POST", "/lists/10/entries/filter"],
    ["POST", "/users/me/entries"],
  ])("%s %s разрешён", async (method, path) => {
    const { http, fetch } = setup(json([]));
    await (method === "GET" ? http.get(path) : http.post(path, {}));
    expect(fetch).toHaveBeenCalledOnce();
  });

  test.each([
    ["GET", "/users/me"],
    ["GET", "/lists/10"],
    ["GET", "/lists/10/entries/filter"],
    ["GET", "/lists/10/elements/../entries"],
    ["GET", "/lists/abc/elements"],
    ["GET", "/workspaces/1/activities"],
    ["GET", "/workspaces/1/activities?limit=20&skip=0&x=1"],
    ["POST", "/lists/10/entries"],
    ["POST", "/lists/10/elements"],
    ["POST", FOLDERS],
  ])("%s %s отклоняется до отправки", async (method, path) => {
    const { http, fetch } = setup(json([]));
    const error = await failure(method === "GET" ? http.get(path) : http.post(path, {}));
    expect(error.reason).toBe("rejected");
    expect(fetch).not.toHaveBeenCalled();
  });
});

describe("запись", () => {
  const VALUE = "/lists/10/entries/task-1_A";
  const FIELD = "/lists/10/elements";
  const UUID = "0a1b2c3d-0000-4000-8000-0123456789ab";
  const NUMBER = `${UUID}_number`;
  const newField = { uuid: UUID, name: "Cross-list priority", elementcategory: 2, elementData: {} };

  test.each([1500, -0.5, 0, null])("значение приоритета %s отправляется", async (value) => {
    const { http, fetch } = setup(json({ [NUMBER]: value }));
    await expect(http.put(VALUE, { [NUMBER]: value })).resolves.toEqual({ [NUMBER]: value });
    const [url, init] = fetch.mock.calls[0]!;
    expect(url).toBe(`https://base.zenkit.com/api/v1${VALUE}`);
    expect(init).toMatchObject({ method: "PUT", body: JSON.stringify({ [NUMBER]: value }) });
  });

  test("поле приоритета отправляется", async () => {
    const { http, fetch } = setup(json([], 201));
    await http.post(FIELD, [newField]);
    expect(fetch.mock.calls[0]![1]).toMatchObject({ method: "POST", body: JSON.stringify([newField]) });
  });

  test.each<[string, string, unknown]>([
    ["два поля", VALUE, { [NUMBER]: 1, "0a1b2c3d-0000-4000-8000-0123456789ac_number": 2 }],
    ["лишнее свойство", VALUE, { [NUMBER]: 1, displayString: "x" }],
    ["нечисловое поле", VALUE, { [`${UUID}_text`]: 1 }],
    ["поле без uuid", VALUE, { sort_number: 1 }],
    ["название задачи", VALUE, { displayString: "x" }],
    ["строка", VALUE, { [NUMBER]: "1" }],
    ["логическое значение", VALUE, { [NUMBER]: true }],
    ["NaN", VALUE, { [NUMBER]: Number.NaN }],
    ["Infinity", VALUE, { [NUMBER]: Infinity }],
    ["нет значения", VALUE, { [NUMBER]: undefined }],
    ["пустой объект", VALUE, {}],
    ["массив", VALUE, [{ [NUMBER]: 1 }]],
    ["не объект", VALUE, null],
    ["другой адрес: список", "/lists/10", { [NUMBER]: 1 }],
    ["другой адрес: поле", `/lists/10/elements/5`, { [NUMBER]: 1 }],
    ["другой адрес: продолжение", `${VALUE}/comments`, { [NUMBER]: 1 }],
    ["другой адрес: выход из каталога", "/lists/10/entries/..", { [NUMBER]: 1 }],
  ])("PUT отклоняется до отправки: %s", async (_name, path, body) => {
    const { http, fetch } = setup(json({}));
    expect((await failure(http.put(path, body))).reason).toBe("rejected");
    expect(fetch).not.toHaveBeenCalled();
  });

  test.each<[string, unknown]>([
    ["другое название", [{ ...newField, name: "Приоритет" }]],
    ["другой вид", [{ ...newField, elementcategory: 1 }]],
    ["лишнее свойство", [{ ...newField, resourceRole: "stage" }]],
    ["настройки поля", [{ ...newField, elementData: { min: 1 } }]],
    ["настройки поля — массив", [{ ...newField, elementData: [] }]],
    ["неверный uuid", [{ ...newField, uuid: "field" }]],
    ["нет uuid", [{ name: newField.name, elementcategory: 2, elementData: {} }]],
    ["два поля", [newField, newField]],
    ["ни одного поля", []],
    ["не массив", newField],
  ])("поле отклоняется до отправки: %s", async (_name, body) => {
    const { http, fetch } = setup(json([]));
    expect((await failure(http.post(FIELD, body))).reason).toBe("rejected");
    expect(fetch).not.toHaveBeenCalled();
  });

  const write = (http: Http) => http.put(VALUE, { [NUMBER]: 1 });
  const addField = (http: Http) => http.post(FIELD, [newField]);

  test("403 на запись — список нельзя изменять, на чтение — обычный отказ", async () => {
    expect((await failure(write(setup(status(403)).http))).reason).toBe("forbidden");
    expect((await failure(addField(setup(status(403)).http))).reason).toBe("forbidden");
    expect((await failure(setup(status(403)).http.post("/users/me/entries", {}))).reason).toBe("rejected");
  });

  test.each([400, 401, 404])("ответ %i на запись — отказ без повтора", async (code) => {
    const { http, fetch } = setup(status(code));
    expect((await failure(write(http))).reason).toBe("rejected");
    expect(fetch).toHaveBeenCalledOnce();
  });

  test("значение отправляется снова после 429, 5xx и обрыва связи", async () => {
    const { http, fetch, sleep } = setup(new TypeError("Failed to fetch"), status(503), json({ ok: true }));
    await expect(write(http)).resolves.toEqual({ ok: true });
    expect(fetch).toHaveBeenCalledTimes(3);
    expect(sleep.mock.calls).toEqual([[1000], [3000]]);

    const broken = setup(new TypeError("Failed to fetch"));
    expect((await failure(write(broken.http))).reason).toBe("unavailable");
    expect(broken.fetch).toHaveBeenCalledTimes(3);
  });

  test("без интернета значение не отправляется снова", async () => {
    vi.spyOn(navigator, "onLine", "get").mockReturnValue(false);
    const { http, fetch } = setup(new TypeError("Failed to fetch"));
    expect((await failure(write(http))).reason).toBe("offline");
    expect(fetch).toHaveBeenCalledOnce();
  });

  test("по истечении времени ожидания значение не отправляется снова", async () => {
    vi.useFakeTimers();
    const fetch = vi.fn<typeof globalThis.fetch>(
      (_url, init) =>
        new Promise((_resolve, reject) => {
          init?.signal?.addEventListener("abort", () => reject(new Error("aborted")));
        }),
    );
    const result = failure(write(createHttp({ apiKey: KEY, fetch, sleep: async () => undefined })));
    await vi.advanceTimersByTimeAsync(30_000);
    expect((await result).reason).toBe("unavailable");
    expect(fetch).toHaveBeenCalledOnce();
  });

  test.each<[string, Reply]>([
    ["429", status(429)],
    ["503", status(503)],
    ["обрыва связи", new TypeError("Failed to fetch")],
  ])("создание поля не повторяется после %s", async (_name, reply) => {
    const { http, fetch } = setup(reply);
    expect((await failure(addField(http))).reason).toBe("unavailable");
    expect(fetch).toHaveBeenCalledOnce();
  });
});

describe("folderOrder", () => {
  test("отдаёт только массив номеров", async () => {
    const { http, fetch } = setup(json({ apiKey: KEY, settings: { sortedWorkspaceIds: [3, 1, 2], other: KEY } }));
    await expect(http.folderOrder()).resolves.toEqual([3, 1, 2]);
    expect(fetch.mock.calls[0]![0]).toBe("https://base.zenkit.com/api/v1/users/me");
  });

  test("запрашивает настройки To Do: без заголовка Zenkit прислал бы порядок папок из Base", async () => {
    const { http, fetch } = setup(status(503), json({ settings: { sortedWorkspaceIds: [1] } }));
    await http.folderOrder();
    const sent = fetch.mock.calls.map(([, init]) => new Headers(init?.headers));
    expect(sent.map((headers) => headers.get("Zenkit-App-Type"))).toEqual(["todos", "todos"]);
    expect(sent.map((headers) => headers.get("Zenkit-API-Key"))).toEqual([KEY, KEY]);
  });

  test.each<[string, Response]>([
    ["настроек нет", json({ apiKey: KEY })],
    ["порядка нет", json({ settings: {} })],
    ["null", json({ settings: { sortedWorkspaceIds: null } })],
    ["не массив", json({ settings: { sortedWorkspaceIds: KEY } })],
    ["не номера", json({ settings: { sortedWorkspaceIds: [1, KEY] } })],
    ["ответ null", json(null)],
    ["не JSON", new Response(KEY)],
  ])("порядок не задан: %s", async (_name, reply) => {
    await expect(setup(reply).http.folderOrder()).resolves.toBeNull();
  });

  test.each([
    [401, "key-rejected"],
    [403, "key-rejected"],
    [404, "rejected"],
    [503, "unavailable"],
  ])("ответ %i — %s", async (code, reason) => {
    expect((await failure(setup(status(code)).http.folderOrder())).reason).toBe(reason);
  });

  test("ключ с недопустимыми символами не отправляется", async () => {
    const fetch = vi.fn<typeof globalThis.fetch>();
    const http = createHttp({ apiKey: "ключ", fetch, sleep: async () => undefined });
    expect((await failure(http.folderOrder())).reason).toBe("key-rejected");
    expect(fetch).not.toHaveBeenCalled();
  });
});

describe("повторы", () => {
  test.each([429, 500, 503])("ответ %i повторяется через 1 и 3 секунды", async (code) => {
    const { http, fetch, sleep } = setup(status(code), status(code), json(["ok"]));

    await expect(http.get(FOLDERS)).resolves.toEqual(["ok"]);

    expect(fetch).toHaveBeenCalledTimes(3);
    expect(sleep.mock.calls).toEqual([[1000], [3000]]);
  });

  test("после двух повторов запрос считается неудачным", async () => {
    const { http, fetch } = setup(status(503));
    expect((await failure(http.get(FOLDERS))).reason).toBe("unavailable");
    expect(fetch).toHaveBeenCalledTimes(3);
  });

  test.each([400, 401, 403, 404])("ответ %i не повторяется", async (code) => {
    const { http, fetch } = setup(status(code));
    expect((await failure(http.get(FOLDERS))).reason).toBe("rejected");
    expect(fetch).toHaveBeenCalledOnce();
  });
});

describe("сбои", () => {
  test("сбой fetch не повторяется и означает недоступность", async () => {
    const { http, fetch } = setup(new TypeError("Failed to fetch"));
    expect((await failure(http.get(FOLDERS))).reason).toBe("unavailable");
    expect(fetch).toHaveBeenCalledOnce();
  });

  test("сбой fetch без интернета", async () => {
    vi.spyOn(navigator, "onLine", "get").mockReturnValue(false);
    const { http } = setup(new TypeError("Failed to fetch"));
    expect((await failure(http.get(FOLDERS))).reason).toBe("offline");
  });

  test("тело не JSON", async () => {
    const { http } = setup(new Response("<html>"));
    expect((await failure(http.get(FOLDERS))).reason).toBe("unexpected");
  });

  test("обрыв при чтении тела означает недоступность, а не изменение формата", async () => {
    const broken = new Response("[]");
    broken.text = async () => {
      throw new TypeError("network error");
    };
    const fetch = async () => broken;
    const http = createHttp({ apiKey: KEY, fetch, sleep: async () => undefined });
    expect((await failure(http.get(FOLDERS))).reason).toBe("unavailable");
  });

  test("через 30 секунд ожидания запрос прерывается", async () => {
    vi.useFakeTimers();
    const fetch: typeof globalThis.fetch = (_url, init) =>
      new Promise((_resolve, reject) => {
        init?.signal?.addEventListener("abort", () => reject(new Error("aborted")));
      });
    const http = createHttp({ apiKey: KEY, fetch, sleep: async () => undefined });
    let reason = "";
    const done = failure(http.get(FOLDERS)).then((error) => (reason = error.reason));

    await vi.advanceTimersByTimeAsync(29_999);
    expect(reason).toBe("");
    await vi.advanceTimersByTimeAsync(1);
    await done;
    expect(reason).toBe("unavailable");
  });
});

test("одновременно выполняется не больше 6 запросов, и выполняются все", async () => {
  let running = 0;
  let peak = 0;
  let total = 0;
  const fetch: typeof globalThis.fetch = async () => {
    total++;
    peak = Math.max(peak, ++running);
    await new Promise((resolve) => setTimeout(resolve, 1));
    running--;
    if (total % 5 === 0) {
      throw new Error("сбой не должен занимать место навсегда");
    }
    return json([]);
  };
  const http = createHttp({ apiKey: KEY, fetch, sleep: async () => undefined });

  await Promise.allSettled(Array.from({ length: 40 }, (_, i) => http.get(`/lists/${i}/elements`)));

  expect(peak).toBe(6);
  expect(total).toBe(40);
});

test("клиенты с общей очередью вместе не превышают минутный лимит", async () => {
  vi.useFakeTimers();
  const fetch = vi.fn<typeof globalThis.fetch>(async () => json([]));
  const scheduler = createScheduler();
  const client = () => createHttp({ apiKey: KEY, fetch, sleep: async () => undefined, scheduler });
  const requests = (http: Http) => Array.from({ length: 80 }, (_, i) => http.get(`/lists/${i}/elements`));

  const all = Promise.all([...requests(client()), ...requests(client())]);
  await vi.advanceTimersByTimeAsync(0);
  expect(fetch).toHaveBeenCalledTimes(120);
  await vi.advanceTimersByTimeAsync(61_000);
  await expect(all).resolves.toHaveLength(160);
});

test("signal прерывает запрос, который идёт, и не даёт отправить следующие", async () => {
  const abort = new AbortController();
  const fetch = vi.fn<typeof globalThis.fetch>(
    (_url, init) =>
      new Promise((_resolve, reject) => {
        init?.signal?.addEventListener("abort", () => reject(new Error("aborted")));
      }),
  );
  const http = createHttp({ apiKey: KEY, fetch, sleep: async () => undefined, signal: abort.signal });
  const running = failure(http.get(FOLDERS));
  abort.abort();
  expect((await running).reason).toBe("unavailable");
  await failure(http.get(FOLDERS));
  expect(fetch).toHaveBeenCalledOnce();
});

describe("checkKey", () => {
  test("обращается к /users/me и не читает тело, в котором есть ключ", async () => {
    const response = json({ apiKey: KEY });
    const readers = (["text", "json", "blob", "arrayBuffer", "bytes", "formData"] as const).map((name) =>
      vi.spyOn(response, name),
    );
    const fetch = vi.fn<typeof globalThis.fetch>(async () => response);
    const http = createHttp({ apiKey: KEY, fetch, sleep: async () => undefined });

    await expect(http.checkKey()).resolves.toBeUndefined();

    expect(fetch.mock.calls[0]![0]).toBe("https://base.zenkit.com/api/v1/users/me");
    for (const reader of readers) {
      expect(reader).not.toHaveBeenCalled();
    }
  });

  test.each([401, 403])("ответ %i означает, что ключ не принят", async (code) => {
    const { http } = setup(status(code));
    expect((await failure(http.checkKey())).reason).toBe("key-rejected");
  });

  test.each([
    [404, "rejected"],
    [503, "unavailable"],
  ])("ответ %i — другая причина", async (code, reason) => {
    const { http } = setup(status(code));
    expect((await failure(http.checkKey())).reason).toBe(reason);
  });

  test("ключ с символами, недопустимыми в заголовке, не отправляется", async () => {
    const fetch = vi.fn<typeof globalThis.fetch>();
    const http = createHttp({ apiKey: "ключ", fetch, sleep: async () => undefined });
    expect((await failure(http.checkKey())).reason).toBe("key-rejected");
    expect(fetch).not.toHaveBeenCalled();
  });
});

test("ключа нет ни в ошибках, ни в консоли", async () => {
  const consoleSpies = (["log", "info", "warn", "error", "debug"] as const).map((name) =>
    vi.spyOn(console, name).mockImplementation(() => undefined),
  );
  const errors = [
    await failure(setup(new TypeError(`bad header ${KEY}`)).http.get(FOLDERS)),
    await failure(setup(status(401)).http.checkKey()),
    await failure(setup(status(500)).http.get(FOLDERS)),
    await failure(setup(new Response(KEY)).http.get(FOLDERS)),
    await failure(setup().http.get("/lists/1")),
    await failure(setup(json({ apiKey: KEY }, 401)).http.folderOrder()),
    await failure(setup(json({ apiKey: KEY }, 500)).http.folderOrder()),
    await failure(setup().http.put("/lists/1/entries/a", { name: KEY })),
  ];
  // Ответ, который не удалось разобрать, тоже не должен попасть в консоль.
  await setup(new Response(KEY)).http.folderOrder();

  for (const error of errors) {
    const everything = [error.message, error.stack, String(error.cause), JSON.stringify(error)].join("\n");
    expect(everything).not.toContain(KEY);
  }
  for (const spy of consoleSpies) {
    expect(spy).not.toHaveBeenCalled();
  }
});
