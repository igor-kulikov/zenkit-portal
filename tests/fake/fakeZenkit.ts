import page1 from "../fixtures/activities-page1.json";
import page2 from "../fixtures/activities-page2.json";
import elements from "../fixtures/elements.json";
import entries from "../fixtures/entries.json";
import folders from "../fixtures/folders.json";

/** Момент, к которому относятся вымышленные данные: 25 декабря 2026, 20:00 в Берлине. */
export const FAKE_NOW = Date.UTC(2026, 11, 25, 19, 0);

/** Zenkit принимает любой ключ, кроме этого. */
export const WRONG_KEY = "wrong";

/**
 * Подставная функция `fetch` с ответами из tests/fixtures. Папка 1 содержит обе страницы событий,
 * у остальных папок событий нет. `override` может вернуть свой ответ или бросить ошибку вместо ответа.
 */
export function fakeZenkit(
  override: (path: string) => Response | Promise<Response> | undefined = () => undefined,
): typeof globalThis.fetch {
  return async (input, init) => {
    const url = new URL(String(input));
    const path = url.pathname.replace("/api/v1", "");
    const keyAccepted = new Headers(init?.headers).get("Zenkit-API-Key") !== WRONG_KEY;

    const replacement = override(path + url.search);
    if (replacement !== undefined) {
      return replacement;
    }
    if (path === "/users/me") {
      return json({}, keyAccepted ? 200 : 401);
    }
    if (path === "/users/me/workspacesWithLists") {
      return json(keyAccepted ? folders : []);
    }
    const list = /^\/lists\/(\d+)\/(elements|entries\/filter)$/.exec(path);
    if (list?.[2] === "elements") {
      return json(elements);
    }
    if (list !== null) {
      const { skip } = JSON.parse(String(init?.body)) as { skip: number };
      return json(skip === 0 ? entries.filter((entry) => entry.listId === Number(list[1])) : []);
    }
    if (path === "/workspaces/1/activities") {
      return json(url.searchParams.get("skip") === "0" ? page1 : page2);
    }
    if (/^\/workspaces\/\d+\/activities$/.test(path)) {
      return json({ thereAreMoreResults: false, activities: [] });
    }
    return json({}, 404);
  };
}

export function json(value: unknown, status = 200): Response {
  return new Response(JSON.stringify(value), { status, headers: { "Content-Type": "application/json" } });
}
