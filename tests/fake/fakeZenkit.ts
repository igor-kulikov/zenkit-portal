import page1 from "../fixtures/activities-page1.json";
import page2 from "../fixtures/activities-page2.json";
import elementsWithPriority from "../fixtures/elements-priority.json";
import elements from "../fixtures/elements.json";
import entriesWithPriority from "../fixtures/entries-priority.json";
import entries from "../fixtures/entries.json";
import foldersOfPriorities from "../fixtures/folders-priority.json";
import folders from "../fixtures/folders.json";

/** Момент, к которому относятся вымышленные данные: 25 декабря 2026, 20:00 в Берлине. */
export const FAKE_NOW = Date.UTC(2026, 11, 25, 19, 0);

/** Zenkit принимает любой ключ, кроме этого. */
export const WRONG_KEY = "wrong";

/** Списки: у первых трёх есть поле приоритета, у «Проект» его нет, у «Огород» оно не числовое. */
export const LISTS = { shopping: 10, repair: 11, contracts: 40, project: 20, garden: 30 } as const;

export type Override = (path: string, method: string) => Response | Promise<Response> | undefined;

/** Задача или поле списка в том виде, в каком их присылает Zenkit. */
export type Raw = Record<string, unknown>;

export interface FakeZenkit {
  readonly fetch: typeof globalThis.fetch;
  /** Задачи всех списков. Тест может менять их так, как пользователь меняет их в Zenkit. */
  readonly entries: Raw[];
  /** Поля каждого списка. */
  readonly elements: Map<number, Raw[]>;
  readonly folders: Raw[];
  /** Личный порядок папок верхнего уровня в To Do. */
  folderOrder: number[] | null;
}

const BASE_FOLDER_ORDER = [1, 2];

/** `uuid` поля приоритета, которое есть в списке с самого начала. */
export const priorityUuid = (listId: number): string => `00000000-0000-4000-8000-0000000000${listId}`;

function initialElements(): Map<number, Raw[]> {
  const withPriority = (listId: number, category: number): Raw[] =>
    structuredClone<Raw[]>(elementsWithPriority).map((element) =>
      element.uuid === priorityUuid(LISTS.shopping)
        ? { ...element, uuid: priorityUuid(listId), elementcategory: category }
        : element,
    );
  return new Map([
    [LISTS.shopping, withPriority(LISTS.shopping, 2)],
    [LISTS.repair, withPriority(LISTS.repair, 2)],
    [LISTS.contracts, withPriority(LISTS.contracts, 2)],
    [LISTS.garden, withPriority(LISTS.garden, 1)],
    [LISTS.project, structuredClone<Raw[]>(elements)],
  ]);
}

/**
 * Вымышленный Zenkit с ответами из tests/fixtures. Папка 1 содержит обе страницы событий, у остальных папок
 * событий нет. Запись приоритета и новое поле видны в следующих ответах. `override` может вернуть свой ответ
 * или бросить ошибку вместо ответа.
 */
export function createFakeZenkit(override: Override = () => undefined): FakeZenkit {
  const zenkit: FakeZenkit = {
    fetch: respond,
    entries: structuredClone<Raw[]>([...entries, ...entriesWithPriority]),
    elements: initialElements(),
    folders: structuredClone<Raw[]>([...folders, ...foldersOfPriorities]),
    folderOrder: [2, 1],
  };
  let nextElementId = 200;

  const entriesOf = (listId: number) => zenkit.entries.filter((entry) => entry.listId === listId);

  function setValue(listId: number, shortId: string, body: Raw): Response {
    const entry = entriesOf(listId).find((item) => item.shortId === shortId);
    const known = Object.keys(body).every((key) =>
      zenkit.elements.get(listId)?.some((element) => `${element.uuid}_number` === key && element.elementcategory === 2),
    );
    if (entry === undefined || !known) {
      return json({}, 404);
    }
    return json(Object.assign(entry, body));
  }

  function addElement(listId: number, [element]: Raw[]): Response {
    const listElements = zenkit.elements.get(listId);
    if (listElements === undefined || element === undefined) {
      return json({}, 404);
    }
    listElements.push({ ...element, id: nextElementId++, resourceRole: null });
    entriesOf(listId).forEach((entry) => (entry[`${element.uuid}_number`] = null));
    return json(listElements, 201);
  }

  function allEntries({ sources, skip, limit }: { sources: { listId: number }[]; skip: number; limit: number }) {
    if (sources.some(({ listId }) => !zenkit.elements.has(listId))) {
      return json({}, 404);
    }
    const found = sources.flatMap(({ listId }) => entriesOf(listId));
    return json({
      filteredTotal: found.length,
      thereAreMoreResults: found.length > skip + limit,
      listEntries: found.slice(skip, skip + limit),
    });
  }

  async function respond(input: RequestInfo | URL, init?: RequestInit): Promise<Response> {
    const url = new URL(String(input));
    const path = url.pathname.replace("/api/v1", "");
    const method = init?.method ?? "GET";
    const headers = new Headers(init?.headers);
    const keyAccepted = headers.get("Zenkit-API-Key") !== WRONG_KEY;
    const body = <T>() => JSON.parse(String(init?.body)) as T;

    const replacement = override(path + url.search, method);
    if (replacement !== undefined) {
      return replacement;
    }
    if (path === "/users/me") {
      // Без заголовка приходят настройки Base, а в них порядок папок другой.
      const order = headers.get("Zenkit-App-Type") === "todos" ? zenkit.folderOrder : BASE_FOLDER_ORDER;
      return keyAccepted ? json({ settings: { sortedWorkspaceIds: order } }) : json({}, 401);
    }
    if (path === "/users/me/workspacesWithLists") {
      return json(keyAccepted ? zenkit.folders : []);
    }
    if (path === "/users/me/entries" && method === "POST") {
      return keyAccepted ? allEntries(body()) : json({}, 401);
    }
    const [, listId, rest] = /^\/lists\/(\d+)\/(.+)$/.exec(path) ?? [];
    if (rest === "elements" && method === "POST") {
      return keyAccepted ? addElement(Number(listId), body()) : json({}, 401);
    }
    if (rest === "elements") {
      return json(zenkit.elements.get(Number(listId)) ?? {}, zenkit.elements.has(Number(listId)) ? 200 : 404);
    }
    if (rest === "entries/filter") {
      return json(body<{ skip: number }>().skip === 0 ? entriesOf(Number(listId)) : []);
    }
    if (rest?.startsWith("entries/") && method === "PUT") {
      return keyAccepted ? setValue(Number(listId), rest.slice("entries/".length), body()) : json({}, 401);
    }
    if (path === "/workspaces/1/activities") {
      return json(url.searchParams.get("skip") === "0" ? page1 : page2);
    }
    if (/^\/workspaces\/\d+\/activities$/.test(path)) {
      return json({ thereAreMoreResults: false, activities: [] });
    }
    return json({}, 404);
  }

  return zenkit;
}

/** Только функция `fetch` вымышленного Zenkit; у каждого вызова своё состояние. */
export const fakeZenkit = (override?: Override): typeof globalThis.fetch => createFakeZenkit(override).fetch;

export function json(value: unknown, status = 200): Response {
  return new Response(JSON.stringify(value), { status, headers: { "Content-Type": "application/json" } });
}
