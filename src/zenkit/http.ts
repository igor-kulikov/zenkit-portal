import { ZenkitError } from "./errors";

const BASE_URL = "https://base.zenkit.com/api/v1";
const KEY_CHECK_PATH = "/users/me";
const MAX_PARALLEL_REQUESTS = 6;
/**
 * Zenkit принимает около 250 запросов в минуту и считает в них проверочные запросы браузера (CORS),
 * то есть каждый запрос портала — за два. Отказ на проверочный запрос скрипт не отличит от обрыва связи,
 * поэтому портал не доводит до отказа, а ждёт сам. Секунда сверх минуты — запас на задержку сети.
 */
const MAX_REQUESTS_PER_PERIOD = 100;
const PERIOD_MS = 61_000;
const TIMEOUT_MS = 30_000;
const RETRY_DELAYS_MS = [1_000, 3_000];

/**
 * Запросы, которые разрешено отправлять (contracts/zenkit-api.md). `GET /users/me` здесь нет:
 * в его ответе лежит сам ключ, поэтому он доступен только через `checkKey()`, где тело не читается.
 */
const ALLOWED_REQUESTS: readonly { readonly method: Method; readonly path: RegExp }[] = [
  { method: "GET", path: /^\/users\/me\/workspacesWithLists$/ },
  { method: "GET", path: /^\/lists\/\d+\/elements$/ },
  { method: "POST", path: /^\/lists\/\d+\/entries\/filter$/ },
  { method: "GET", path: /^\/workspaces\/\d+\/activities\?limit=\d+&skip=\d+$/ },
];

type Method = "GET" | "POST";

export interface HttpOptions {
  readonly apiKey: string;
  readonly fetch: typeof globalThis.fetch;
  readonly sleep: (ms: number) => Promise<void>;
}

export interface Http {
  get(path: string): Promise<unknown>;
  post(path: string, body: unknown): Promise<unknown>;
  checkKey(): Promise<void>;
}

export function createHttp({ apiKey, fetch, sleep }: HttpOptions): Http {
  const parallel = createSemaphore(MAX_PARALLEL_REQUESTS);
  const perPeriod = createSemaphore(MAX_REQUESTS_PER_PERIOD);

  async function withLimits<T>(action: () => Promise<T>): Promise<T> {
    await parallel.acquire();
    try {
      await perPeriod.acquire();
      setTimeout(perPeriod.release, PERIOD_MS);
      return await action();
    } finally {
      parallel.release();
    }
  }

  /** Одна попытка. `read` вызывается только для успешного ответа, тело остальных не читается. */
  async function attempt<T>(
    method: Method,
    path: string,
    body: unknown,
    read: (response: Response) => Promise<T>,
  ): Promise<{ status: number; value?: T }> {
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), TIMEOUT_MS);
    try {
      const headers: Record<string, string> = { "Zenkit-API-Key": apiKey };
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
      throw globalThis.navigator?.onLine === false
        ? new ZenkitError("offline", "Нет соединения с интернетом")
        : new ZenkitError("unavailable", `Zenkit не ответил на ${method} ${path}`);
    } finally {
      clearTimeout(timer);
    }
  }

  async function send<T>(
    method: Method,
    path: string,
    body: unknown,
    read: (response: Response) => Promise<T>,
  ): Promise<T> {
    for (let tries = 0; ; tries++) {
      const { status, value } = await withLimits(() => attempt(method, path, body, read));
      if (status >= 200 && status < 300) {
        return value as T;
      }
      const temporary = status === 429 || status >= 500;
      const delay = RETRY_DELAYS_MS[tries];
      if (!temporary) {
        const keyRejected = path === KEY_CHECK_PATH && (status === 401 || status === 403);
        throw new ZenkitError(
          keyRejected ? "key-rejected" : "rejected",
          `Zenkit ответил ${status} на ${method} ${path}`,
        );
      }
      if (delay === undefined) {
        throw new ZenkitError("unavailable", `Zenkit ответил ${status} на ${method} ${path}`);
      }
      await sleep(delay);
    }
  }

  async function sendAllowed(method: Method, path: string, body?: unknown): Promise<unknown> {
    if (!ALLOWED_REQUESTS.some((allowed) => allowed.method === method && allowed.path.test(path))) {
      throw new ZenkitError("rejected", `Запрос ${method} ${path} не разрешён порталу`);
    }
    const text = await send(method, path, body, (response) => response.text());
    try {
      return JSON.parse(text) as unknown;
    } catch {
      throw new ZenkitError("unexpected", `Ответ Zenkit на ${method} ${path} не является JSON`);
    }
  }

  return {
    get: (path) => sendAllowed("GET", path),
    post: (path, body) => sendAllowed("POST", path, body),
    async checkKey() {
      // Такую строку браузер не примет как заголовок, и сбой выглядел бы как недоступность Zenkit.
      if (!/^[\x20-\x7e]+$/.test(apiKey)) {
        throw new ZenkitError("key-rejected", "В ключе есть недопустимые символы");
      }
      await send("GET", KEY_CHECK_PATH, undefined, async (response) => discardBody(response));
    },
  };
}

function discardBody(response: Response): void {
  response.body?.cancel().catch(() => undefined);
}

interface Semaphore {
  acquire(): Promise<void>;
  release(): void;
}

/** Выдаёт не больше `limit` мест одновременно; остальные ждут в порядке вызова. */
function createSemaphore(limit: number): Semaphore {
  const waiting: (() => void)[] = [];
  let free = limit;
  return {
    async acquire() {
      if (free > 0) {
        free--;
      } else {
        await new Promise<void>((resolve) => waiting.push(resolve));
      }
    },
    release() {
      const next = waiting.shift();
      if (next === undefined) {
        free++;
      } else {
        // Место сразу переходит к ожидающему, поэтому `free` не меняется.
        next();
      }
    },
  };
}
