import { PRIORITY_FIELD_NAME } from "../priorities/model";
import { ZenkitError } from "./errors";
import type { ZenkitErrorReason } from "./errors";
import { createScheduler } from "./scheduler";
import type { Priority, Scheduler } from "./scheduler";

const BASE_URL = "https://base.zenkit.com/api/v1";
const KEY_CHECK_PATH = "/users/me";
/** У каждого приложения Zenkit свои настройки. Без этого заголовка придут настройки Base, а не To Do. */
const TODO_SETTINGS: Readonly<Record<string, string>> = { "Zenkit-App-Type": "todos" };
const TIMEOUT_MS = 30_000;
const RETRY_DELAYS_MS = [1_000, 3_000];

type Method = "GET" | "POST" | "PUT";

interface AllowedRequest {
  readonly method: Method;
  readonly path: RegExp;
  /** Есть только у запросов, которые меняют данные: какое тело разрешено отправить. */
  readonly writes?: (body: unknown) => boolean;
  /**
   * Когда повторять запрос: `temporary` — после 429 и 5xx, `connection` — ещё и после обрыва связи,
   * `never` — никогда.
   */
  readonly retry: "temporary" | "connection" | "never";
}

/**
 * Запросы, которые разрешено отправлять (contracts/zenkit-api.md обеих спецификаций). `GET /users/me` здесь нет:
 * в его ответе лежит сам ключ, поэтому он доступен только через `checkKey()`, где тело не читается, и через
 * `folderOrder()`, которая отдаёт только порядок папок.
 */
const ALLOWED_REQUESTS: readonly AllowedRequest[] = [
  { method: "GET", path: /^\/users\/me\/workspacesWithLists$/, retry: "temporary" },
  { method: "GET", path: /^\/lists\/\d+\/elements$/, retry: "temporary" },
  { method: "POST", path: /^\/lists\/\d+\/entries\/filter$/, retry: "temporary" },
  { method: "GET", path: /^\/workspaces\/\d+\/activities\?limit=\d+&skip=\d+$/, retry: "temporary" },
  { method: "POST", path: /^\/users\/me\/entries$/, retry: "temporary" },
  // Записать то же самое значение ещё раз безопасно.
  { method: "PUT", path: /^\/lists\/\d+\/entries\/[\w-]+$/, writes: isPriorityValue, retry: "connection" },
  // Названия полей не уникальны, и повтор мог бы создать второе поле.
  { method: "POST", path: /^\/lists\/\d+\/elements$/, writes: isPriorityField, retry: "never" },
];
const KEY_CHECK: AllowedRequest = { method: "GET", path: /^\/users\/me$/, retry: "temporary" };

const UUID = "[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}";
const UUID_ONLY = new RegExp(`^${UUID}$`, "i");
const NUMBER_FIELD = new RegExp(`^${UUID}_number$`, "i");

/** Ровно одно числовое поле: тем же запросом можно было бы переименовать или закрыть задачу. */
function isPriorityValue(body: unknown): boolean {
  if (!isPlainObject(body)) {
    return false;
  }
  const [[key, value] = ["", undefined], ...others] = Object.entries(body);
  return others.length === 0 && NUMBER_FIELD.test(key) && (value === null || Number.isFinite(value));
}

/** Ровно одно новое числовое поле с названием поля приоритета. */
function isPriorityField(body: unknown): boolean {
  if (!Array.isArray(body) || body.length !== 1 || !isPlainObject(body[0])) {
    return false;
  }
  const { uuid, name, elementcategory, elementData, ...others } = body[0];
  return (
    Object.keys(others).length === 0 &&
    typeof uuid === "string" &&
    UUID_ONLY.test(uuid) &&
    name === PRIORITY_FIELD_NAME &&
    elementcategory === 2 &&
    isPlainObject(elementData) &&
    Object.keys(elementData).length === 0
  );
}

function isPlainObject(value: unknown): value is Readonly<Record<string, unknown>> {
  return typeof value === "object" && value !== null && Object.getPrototypeOf(value) === Object.prototype;
}

export interface HttpOptions {
  readonly apiKey: string;
  readonly fetch: typeof globalThis.fetch;
  readonly sleep: (ms: number) => Promise<void>;
  /** Общая очередь запросов; без неё у клиента будет своя. */
  readonly scheduler?: Scheduler;
  readonly priority?: Priority;
  /** Прерывает запросы, которые уже идут, и отменяет ожидающие. */
  readonly signal?: AbortSignal;
}

export interface Http {
  get(path: string): Promise<unknown>;
  post(path: string, body: unknown): Promise<unknown>;
  put(path: string, body: unknown): Promise<unknown>;
  checkKey(): Promise<void>;
  /**
   * Проверяет ключ, как `checkKey()`, и возвращает `id` папок верхнего уровня в личном порядке пользователя
   * из Zenkit To Do или `null`, если порядок не задан. Остальное содержимое ответа наружу не попадает.
   */
  folderOrder(): Promise<number[] | null>;
}

export function createHttp(options: HttpOptions): Http {
  const { apiKey, fetch, sleep, scheduler = createScheduler(), priority = "screen", signal } = options;

  /**
   * Одна попытка. `read` вызывается только для успешного ответа, тело остальных не читается.
   * `status` равен `null`, если связь оборвалась.
   */
  async function attempt<T>(
    method: Method,
    path: string,
    body: unknown,
    read: (response: Response) => Promise<T>,
    extraHeaders: Readonly<Record<string, string>>,
  ): Promise<{ status: number | null; value?: T }> {
    const controller = new AbortController();
    const abort = () => controller.abort();
    const timer = setTimeout(abort, TIMEOUT_MS);
    signal?.addEventListener("abort", abort);
    try {
      const headers: Record<string, string> = { ...extraHeaders, "Zenkit-API-Key": apiKey };
      if (body !== undefined) {
        headers["Content-Type"] = "application/json";
      }
      const response = await fetch(BASE_URL + path, {
        method,
        headers,
        credentials: "omit",
        cache: "no-store",
        // При переадресации браузер отправил бы ключ по новому адресу, минуя белый список.
        redirect: "error",
        signal: controller.signal,
        ...(body === undefined ? {} : { body: JSON.stringify(body) }),
      });
      if (response.ok) {
        return { status: response.status, value: await read(response) };
      }
      discardBody(response);
      return { status: response.status };
    } catch {
      // Исходная ошибка не передаётся дальше: в ней могут быть заголовки запроса.
      if (globalThis.navigator?.onLine === false) {
        throw new ZenkitError("offline", "Нет соединения с интернетом");
      }
      // Истекло время ожидания или загрузку отменили.
      if (controller.signal.aborted) {
        throw noResponse(method, path);
      }
      return { status: null };
    } finally {
      clearTimeout(timer);
      signal?.removeEventListener("abort", abort);
    }
  }

  async function send<T>(
    { method, writes, retry }: AllowedRequest,
    path: string,
    body: unknown,
    read: (response: Response) => Promise<T>,
    extraHeaders: Readonly<Record<string, string>> = {},
  ): Promise<T> {
    for (let tries = 0; ; tries++) {
      const { status, value } = await scheduler.run(
        () => attempt(method, path, body, read, extraHeaders),
        priority,
        signal,
      );
      if (status !== null && status >= 200 && status < 300) {
        return value as T;
      }
      if (status !== null && status !== 429 && status < 500) {
        throw new ZenkitError(refusalReason(status, path, writes !== undefined), refusal(status, method, path));
      }
      const delay = RETRY_DELAYS_MS[tries];
      if (delay === undefined || retry === "never" || (status === null && retry !== "connection")) {
        throw status === null
          ? noResponse(method, path)
          : new ZenkitError("unavailable", refusal(status, method, path));
      }
      await sleep(delay);
    }
  }

  async function sendAllowed(method: Method, path: string, body?: unknown): Promise<unknown> {
    const allowed = ALLOWED_REQUESTS.find((request) => request.method === method && request.path.test(path));
    if (allowed === undefined || allowed.writes?.(body) === false) {
      throw new ZenkitError("rejected", `Запрос ${method} ${path} не разрешён порталу`);
    }
    const text = await send(allowed, path, body, (response) => response.text());
    try {
      return JSON.parse(text) as unknown;
    } catch {
      throw new ZenkitError("unexpected", `Ответ Zenkit на ${method} ${path} не является JSON`);
    }
  }

  async function sendKeyCheck<T>(
    read: (response: Response) => Promise<T>,
    extraHeaders?: Readonly<Record<string, string>>,
  ): Promise<T> {
    // Такую строку браузер не примет как заголовок, и сбой выглядел бы как недоступность Zenkit.
    if (!/^[\x20-\x7e]+$/.test(apiKey)) {
      throw new ZenkitError("key-rejected", "В ключе есть недопустимые символы");
    }
    return send(KEY_CHECK, KEY_CHECK_PATH, undefined, read, extraHeaders);
  }

  return {
    get: (path) => sendAllowed("GET", path),
    post: (path, body) => sendAllowed("POST", path, body),
    put: (path, body) => sendAllowed("PUT", path, body),
    checkKey: () => sendKeyCheck(async (response) => discardBody(response)),
    folderOrder: () => sendKeyCheck(async (response) => parseFolderOrder(await response.text()), TODO_SETTINGS),
  };
}

function refusalReason(status: number, path: string, isWrite: boolean): ZenkitErrorReason {
  if (path === KEY_CHECK_PATH && (status === 401 || status === 403)) {
    return "key-rejected";
  }
  return isWrite && status === 403 ? "forbidden" : "rejected";
}

const refusal = (status: number, method: Method, path: string): string =>
  `Zenkit ответил ${status} на ${method} ${path}`;

const noResponse = (method: Method, path: string): ZenkitError =>
  new ZenkitError("unavailable", `Zenkit не ответил на ${method} ${path}`);

/** Порядок папок не документирован, поэтому ответ другого вида означает только, что порядок не задан. */
function parseFolderOrder(text: string): number[] | null {
  try {
    const order: unknown = JSON.parse(text)?.settings?.sortedWorkspaceIds;
    return Array.isArray(order) && order.every((id) => typeof id === "number") ? [...order] : null;
  } catch {
    return null;
  }
}

function discardBody(response: Response): void {
  response.body?.cancel().catch(() => undefined);
}
