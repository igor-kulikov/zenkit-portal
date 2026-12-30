import { expect, test } from "vitest";
import { fakeZenkit, json, LISTS, priorityUuid } from "./fakeZenkit";
import type { Raw } from "./fakeZenkit";

const BASE = "https://base.zenkit.com/api/v1";
const NEW_FIELD = "11111111-1111-4111-8111-111111111111";

const send = async (fetch: typeof globalThis.fetch, method: string, path: string, body?: unknown) => {
  const response = await fetch(BASE + path, { method, ...(body === undefined ? {} : { body: JSON.stringify(body) }) });
  return { status: response.status, body: (await response.json()) as unknown };
};

async function taskOf(fetch: typeof globalThis.fetch, listId: number, shortId: string): Promise<Raw | undefined> {
  const { body } = await send(fetch, "POST", "/users/me/entries", { sources: [{ listId }], skip: 0, limit: 100 });
  return (body as { listEntries: Raw[] }).listEntries.find((entry) => entry.shortId === shortId);
}

test("общий запрос отдаёт задачи перечисленных списков постранично", async () => {
  const fetch = fakeZenkit();
  const sources = [{ listId: LISTS.project }, { listId: LISTS.contracts }];
  const first = await send(fetch, "POST", "/users/me/entries", { sources, skip: 0, limit: 3 });
  const second = await send(fetch, "POST", "/users/me/entries", { sources, skip: 3, limit: 3 });
  expect(first.body).toMatchObject({ filteredTotal: 4, thereAreMoreResults: true });
  expect(second.body).toMatchObject({ thereAreMoreResults: false, listEntries: [{ shortId: "t-invoice" }] });
  expect((await send(fetch, "POST", "/users/me/entries", { sources: [{ listId: 999 }] })).status).toBe(404);
});

test("записанное значение видно в следующих ответах, но не в другом Zenkit", async () => {
  const fetch = fakeZenkit();
  const field = `${priorityUuid(LISTS.contracts)}_number`;
  const reply = await send(fetch, "PUT", `/lists/${LISTS.contracts}/entries/t-invoice`, { [field]: 1500 });
  expect(reply).toMatchObject({ status: 200, body: { shortId: "t-invoice", [field]: 1500 } });
  expect(await taskOf(fetch, LISTS.contracts, "t-invoice")).toMatchObject({ [field]: 1500 });
  expect(await taskOf(fakeZenkit(), LISTS.contracts, "t-invoice")).toMatchObject({ [field]: null });
});

test("нет задачи или числового поля — 404", async () => {
  const fetch = fakeZenkit();
  const write = (listId: number, shortId: string, uuid = priorityUuid(listId)) =>
    send(fetch, "PUT", `/lists/${listId}/entries/${shortId}`, { [`${uuid}_number`]: 1 });
  expect((await write(LISTS.contracts, "t-nothing")).status).toBe(404);
  expect((await write(LISTS.project, "t-report")).status).toBe(404);
  expect((await write(LISTS.garden, "t-seeds")).status).toBe(404);
});

test("созданное поле есть в полях списка и у каждой его задачи", async () => {
  const fetch = fakeZenkit();
  const element = { uuid: NEW_FIELD, name: "Cross-list priority", elementcategory: 2, elementData: {} };
  const created = await send(fetch, "POST", `/lists/${LISTS.project}/elements`, [element]);
  expect(created.status).toBe(201);
  expect((created.body as Raw[]).at(-1)).toMatchObject(element);
  expect((await send(fetch, "GET", `/lists/${LISTS.project}/elements`)).body).toEqual(created.body);
  expect(await taskOf(fetch, LISTS.project, "t-report")).toHaveProperty(`${NEW_FIELD}_number`, null);
});

test("порядок папок приходит вместе с проверкой ключа: с заголовком — из To Do, без него — из Base", async () => {
  const fetch = fakeZenkit();
  const todo = await fetch(`${BASE}/users/me`, { headers: { "Zenkit-App-Type": "todos" } });
  expect(await todo.json()).toEqual({ settings: { sortedWorkspaceIds: [2, 1] } });
  expect((await send(fetch, "GET", "/users/me")).body).toEqual({ settings: { sortedWorkspaceIds: [1, 2] } });
});

test("override получает адрес и метод запроса", async () => {
  const fetch = fakeZenkit((path, method) => (method === "PUT" ? json({ path }, 403) : undefined));
  expect(await send(fetch, "PUT", "/lists/10/entries/t-food", {})).toEqual({
    status: 403,
    body: { path: "/lists/10/entries/t-food" },
  });
  expect((await send(fetch, "GET", "/lists/10/elements")).status).toBe(200);
});
