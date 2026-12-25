import { describe, expect, test } from "vitest";
import { ZenkitError } from "../../src/zenkit/errors";
import { parseEvent, parseFeedPage, parseFolders, parseStage, parseTasks } from "../../src/zenkit/parse";
import page1 from "../fixtures/activities-page1.json";
import page2 from "../fixtures/activities-page2.json";
import elements from "../fixtures/elements.json";
import entries from "../fixtures/entries.json";
import folders from "../fixtures/folders.json";

const stage = parseStage(elements);

function expectUnexpected(action: () => unknown) {
  let error: unknown;
  try {
    action();
  } catch (caught) {
    error = caught;
  }
  expect(error).toBeInstanceOf(ZenkitError);
  expect((error as ZenkitError).reason).toBe("unexpected");
}

/** Копия объекта без одного поля. */
function without(source: object, field: string): object {
  return Object.fromEntries(Object.entries(source).filter(([name]) => name !== field));
}

describe("parseFolders", () => {
  test("остаются только действующие списки To Do, папки без списков сохраняются", () => {
    expect(parseFolders(folders)).toEqual([
      {
        id: 1,
        name: "Дом",
        lists: [
          { id: 11, shortId: "def", name: "Ремонт", folderId: 1 },
          { id: 10, shortId: "abc", name: "Покупки", folderId: 1 },
        ],
      },
      { id: 2, name: "Работа", lists: [{ id: 20, shortId: "ghi", name: "Проект", folderId: 2 }] },
      { id: 3, name: "Пустая папка", lists: [] },
    ]);
  });

  test("неожиданный ответ", () => {
    expectUnexpected(() => parseFolders({}));
    expectUnexpected(() => parseFolders([null]));
    for (const field of ["id", "name", "lists"]) {
      expectUnexpected(() => parseFolders([without(folders[0]!, field)]));
    }
    for (const field of ["id", "shortId", "name", "resourceType", "deprecated_at"]) {
      expectUnexpected(() => parseFolders([{ id: 1, name: "Дом", lists: [without(folders[0]!.lists[0]!, field)] }]));
    }
  });
});

describe("parseStage", () => {
  test("закрытый этап определяется по роли, а не по названию", () => {
    expect(stage).toEqual({ field: "stage-uuid_categories", doneIds: new Set([1001]) });
  });

  test("неожиданный ответ", () => {
    expectUnexpected(() => parseStage([]));
    expectUnexpected(() => parseStage([elements[0]]));
    expectUnexpected(() => parseStage([without(elements[1]!, "uuid")]));
    expectUnexpected(() => parseStage([without(elements[1]!, "elementData")]));
    const noDone = { ...elements[1], elementData: { predefinedCategories: [{ id: 1, resourceRole: "todo" }] } };
    expectUnexpected(() => parseStage([noDone]));
  });
});

describe("parseTasks", () => {
  test("задача с чек-листом", () => {
    expect(parseTasks(entries, stage)[0]).toEqual({
      shortId: "t-food",
      listId: 10,
      title: "Продукты на неделю",
      closed: false,
      checklists: [
        {
          uuid: "cl-food",
          subtasks: [
            { text: "Хлеб", closed: true },
            { text: "Молоко безлактозное", closed: true },
            { text: "Сыр", closed: false },
            { text: "Кофе", closed: true },
          ],
        },
      ],
    });
  });

  test("закрыта задача с этапом done; с пустым этапом — открыта", () => {
    const closed = parseTasks(entries, stage).map((task) => [task.shortId, task.closed]);
    expect(Object.fromEntries(closed)).toEqual({
      "t-food": false,
      "t-gift": true,
      "t-old": true,
      "t-paint-new": true,
      "t-html": true,
      "t-report": false,
    });
  });

  test("неожиданный ответ", () => {
    for (const field of ["shortId", "listId", "displayString", "stage-uuid_categories", "checklists"]) {
      expectUnexpected(() => parseTasks([without(entries[0]!, field)], stage));
    }
    const withChecklist = (checklist: object) => [{ ...entries[0], checklists: [checklist] }];
    expectUnexpected(() => parseTasks(withChecklist({ items: [] }), stage));
    expectUnexpected(() => parseTasks(withChecklist({ uuid: "x" }), stage));
    expectUnexpected(() => parseTasks(withChecklist({ uuid: "x", items: [{ text: "а" }] }), stage));
    expectUnexpected(() => parseTasks(withChecklist({ uuid: "x", items: [{ checked: true }] }), stage));
  });
});

describe("события", () => {
  test("все семь видов распознаются, остальные события пропускаются", () => {
    const events = [...parseFeedPage(page1).events, ...parseFeedPage(page2).events];
    expect(events.map((event) => [event.id, event.kind])).toEqual([
      [920, "SubtaskClosed"],
      [919, "SubtaskRenamed"],
      [918, "SubtaskClosed"],
      [917, "SubtaskReopened"],
      [916, "SubtaskClosed"],
      [915, "SubtaskRemoved"],
      [914, "SubtaskClosed"],
      [913, "TaskMoved"],
      [912, "TaskClosed"],
      [910, "TaskClosed"],
      [910, "TaskClosed"],
      [909, "TaskReopened"],
      [908, "TaskClosed"],
      [904, "SubtaskClosed"],
      [903, "SubtaskClosed"],
      [902, "TaskClosed"],
      [901, "SubtaskClosed"],
    ]);
  });

  test("поля событий", () => {
    const common = { listId: 10, taskShortId: "t-food" };
    const byId = (id: number) => parseFeedPage(page1).events.find((event) => event.id === id);
    expect(byId(920)).toEqual({
      ...common,
      id: 920,
      at: Date.UTC(2026, 11, 25, 18, 20),
      kind: "SubtaskClosed",
      checklistUuid: "cl-food",
      text: "Хлеб",
    });
    expect(byId(919)).toMatchObject({ fromText: "Молоко", toText: "Молоко безлактозное", checklistUuid: "cl-food" });
    expect(byId(913)).toMatchObject({ taskShortId: "t-paint", toShortId: "t-paint-new", toListShortId: "def" });
  });

  test("событие типа 2, которое не меняет закрытость, пропускается", () => {
    const change = (from: unknown, to: unknown) =>
      parseEvent({
        ...page1.activities[8],
        changedData: { categories: { valueFromIsDone: from, valueToIsDone: to } },
      })?.kind;
    expect(change(false, true)).toBe("TaskClosed");
    expect(change(true, false)).toBe("TaskReopened");
    expect(change(false, false)).toBeUndefined();
    expect(change(undefined, undefined)).toBeUndefined();
  });

  test.each(["listId", "listEntryShortId", "changedData"])("событие без %s пропускается", (field) => {
    expect(parseEvent(without(page1.activities[0]!, field))).toBeNull();
    expect(parseEvent({ ...page1.activities[0], [field]: null })).toBeNull();
  });

  test.each([3, 33, 34, 35, 36])("событие типа %i без нужных полей пропускается", (type) => {
    expect(parseEvent({ ...page1.activities[0], type, changedData: {} })).toBeNull();
  });

  test.each(["id", "type", "created_at"])("поле %s обязательно", (field) => {
    expectUnexpected(() => parseEvent(without(page1.activities[0]!, field)));
  });

  test("неверное время", () => {
    expectUnexpected(() => parseEvent({ ...page1.activities[0], created_at: "вчера" }));
  });
});

describe("parseFeedPage", () => {
  test("считает пропущенные события и время последнего", () => {
    expect(parseFeedPage(page1)).toMatchObject({
      received: 11,
      hasMore: true,
      oldestAt: Date.UTC(2026, 11, 25, 12, 5),
    });
    expect(parseFeedPage(page2)).toMatchObject({ received: 10, hasMore: false });
    expect(parseFeedPage({ thereAreMoreResults: false, activities: [] })).toEqual({
      events: [],
      received: 0,
      oldestAt: null,
      hasMore: false,
    });
  });

  test("неожиданный ответ", () => {
    expectUnexpected(() => parseFeedPage([]));
    expectUnexpected(() => parseFeedPage({ activities: [] }));
    expectUnexpected(() => parseFeedPage({ thereAreMoreResults: false }));
  });
});
