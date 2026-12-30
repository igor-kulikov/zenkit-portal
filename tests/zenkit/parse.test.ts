import { describe, expect, test } from "vitest";
import { ZenkitError } from "../../src/zenkit/errors";
import {
  parseEvent,
  groupByList,
  parseFeedPage,
  parseFolders,
  parseListFields,
  parsePriorityTasks,
  parseStage,
  parseTasks,
  parseTodoFolders,
} from "../../src/zenkit/parse";
import { LISTS, priorityUuid } from "../fake/fakeZenkit";
import page1 from "../fixtures/activities-page1.json";
import page2 from "../fixtures/activities-page2.json";
import elementsWithPriority from "../fixtures/elements-priority.json";
import elements from "../fixtures/elements.json";
import entriesWithPriority from "../fixtures/entries-priority.json";
import entries from "../fixtures/entries.json";
import nestedFolders from "../fixtures/folders-priority.json";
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

describe("parseTodoFolders", () => {
  test("вложенность, порядок и вид папок", () => {
    const parsed = parseTodoFolders([...folders, ...nestedFolders]);
    expect(parsed.map(({ lists, ...folder }) => folder)).toEqual([
      { id: 1, name: "Дом", parentId: null, isFolder: true, sortOrder: 1 },
      { id: 2, name: "Работа", parentId: null, isFolder: true, sortOrder: 2 },
      { id: 3, name: "Пустая папка", parentId: null, isFolder: true, sortOrder: null },
      { id: 4, name: "Дача", parentId: 1, isFolder: true, sortOrder: 1 },
      { id: 5, name: "Общие документы", parentId: null, isFolder: false, sortOrder: 3 },
      { id: 6, name: "Клиенты", parentId: 2, isFolder: true, sortOrder: 1 },
    ]);
    expect(parsed[0]?.lists).toEqual([
      { id: 11, shortId: "def", name: "Ремонт", folderId: 1, sortOrder: 2 },
      { id: 10, shortId: "abc", name: "Покупки", folderId: 1, sortOrder: 1 },
    ]);
    expect(parsed[3]?.lists).toEqual([{ id: 30, shortId: "mno", name: "Огород", folderId: 4, sortOrder: null }]);
  });

  test("неожиданный ответ", () => {
    expectUnexpected(() => parseTodoFolders({}));
    for (const field of ["id", "name", "lists", "resourceType"]) {
      expectUnexpected(() => parseTodoFolders([without(folders[0]!, field)]));
    }
    expectUnexpected(() => parseTodoFolders([{ ...folders[0], sortOrder: "первая" }]));
  });
});

describe("parseListFields", () => {
  const PRIORITY = priorityUuid(LISTS.shopping);
  const OTHER = priorityUuid(LISTS.repair);
  const element = (fields: object) => ({ ...elementsWithPriority[2]!, ...fields });
  const priorityOf = (...added: object[]) => parseListFields([...elements, ...added]).priority;

  test("этап, поле приоритета и uuid всех полей", () => {
    expect(parseListFields([...elementsWithPriority, element({ id: 50, uuid: OTHER, name: "Цена" })])).toEqual({
      stage,
      priority: PRIORITY,
      knownStages: new Set([1000, 1001, 1002]),
      knownFields: new Set(["title-uuid", "stage-uuid", PRIORITY, OTHER]),
    });
    expect(parseListFields(elements)).toEqual({
      stage,
      priority: null,
      knownStages: new Set([1000, 1001, 1002]),
      knownFields: new Set(["title-uuid", "stage-uuid"]),
    });
  });

  test("пробелы по краям названия не учитываются, другое название не подходит", () => {
    expect(priorityOf(element({ name: "  Cross-list priority " }))).toBe(PRIORITY);
    expect(priorityOf(element({ name: "Приоритет" }))).toBeNull();
  });

  test("из нескольких числовых полей берётся поле с наименьшим id, нечисловые не учитываются", () => {
    const text = element({ id: 1, uuid: "text-uuid", elementcategory: 1 });
    expect(priorityOf(text, element({ id: 9 }), element({ id: 8, uuid: OTHER }))).toBe(OTHER);
  });

  test("поле только нечислового вида", () => {
    expect(priorityOf(element({ elementcategory: 1 }))).toBe("wrong-type");
  });

  test("неожиданный ответ", () => {
    expectUnexpected(() => parseListFields({}));
    expectUnexpected(() => parseListFields([element({})]));
    expectUnexpected(() => priorityOf(without(element({}), "uuid")));
  });
});

describe("parsePriorityTasks", () => {
  const KEY = `${priorityUuid(LISTS.shopping)}_number`;
  const shopping = parseListFields(elementsWithPriority);
  const project = parseListFields(elements);
  const food = entries[0]!;
  const parse = (...tasks: object[]) => parsePriorityTasks(tasks, shopping);

  test("открытые задачи; закрытые — только со значением", () => {
    const byList = groupByList([...entries, ...entriesWithPriority]);
    expect(parsePriorityTasks(byList.get(LISTS.shopping), shopping)).toEqual({
      open: [
        { shortId: "t-food", listId: 10, title: "Продукты на неделю", sortOrder: -3, priority: 2000, subtasks: ["Сыр"] },
        { shortId: "t-coffee", listId: 10, title: "Купить кофе в зёрнах", sortOrder: -4, priority: null, subtasks: [] },
        { shortId: "t-lamp", listId: 10, title: "Лампочки для кухни", sortOrder: -0.5, priority: 4000, subtasks: [] },
      ],
      closed: [{ shortId: "t-gift", listId: 10, priority: 1500 }],
      stale: false,
      newStages: new Set(),
    });
    expect(parsePriorityTasks(byList.get(LISTS.project), project).open).toEqual([
      { shortId: "t-report", listId: 20, title: "Подготовить презентацию", sortOrder: 1, priority: null, subtasks: [] },
      { shortId: "t-slides", listId: 20, title: "Отрепетировать доклад", sortOrder: -1, priority: null, subtasks: [] },
    ]);
  });

  test("подзадачи — только невыполненные, из всех чек-листов по порядку", () => {
    const item = (text: string, checked: boolean) => ({ text, checked });
    const checklists = [
      { uuid: "1", items: [item("б", false), item("а", true)] },
      { uuid: "2", items: [] },
      { uuid: "3", items: [item("а", false), item("б", false)] },
    ];
    expect(parse({ ...food, checklists }).open[0]!.subtasks).toEqual(["б", "а", "б"]);
  });

  test("без чек-листов задача разобрана", () => {
    expect(parse(without(food, "checklists")).open).toMatchObject([{ shortId: "t-food", subtasks: [] }]);
    expect(parse({ ...food, checklists: null }).open).toMatchObject([{ shortId: "t-food", subtasks: [] }]);
  });

  test.each<[string, object]>([
    ["нет ключа этапа", without(food, "stage-uuid_categories")],
    ["нет ключа поля приоритета", without(food, KEY)],
    ["есть неизвестное числовое поле", { ...food, [`${priorityUuid(99)}_number`]: null }],
  ])("поля списка устарели: %s", (_name, task) => {
    expect(parse(food, task)).toEqual({ open: [], closed: [], stale: true, newStages: new Set() });
  });

  test("в списке без поля приоритета новое числовое поле — тоже признак", () => {
    expect(parsePriorityTasks([food], project).stale).toBe(true);
  });

  test("неизвестный этап отмечен, а задачи разобраны", () => {
    const task = { ...food, "stage-uuid_categories": [1000, 5] };
    expect(parse(task)).toMatchObject({ open: [{ shortId: "t-food" }], stale: false, newStages: new Set([5]) });
  });

  test("число в известном нечисловом поле, например вычисляемом, не признак", () => {
    const uuid = priorityUuid(99);
    const formula = { ...elementsWithPriority[2]!, id: 7, uuid, name: "Сумма", elementcategory: 7 };
    const fields = parseListFields([...elementsWithPriority, formula]);
    expect(parsePriorityTasks([{ ...food, [`${uuid}_number`]: 5 }], fields)).toMatchObject({ stale: false });
  });

  test("неожиданный ответ", () => {
    expectUnexpected(() => parsePriorityTasks({}, shopping));
    expectUnexpected(() => groupByList({}));
    expectUnexpected(() => groupByList([without(food, "listId")]));
    for (const field of ["shortId", "listId", "displayString", "sortOrder"]) {
      expectUnexpected(() => parse(without(food, field)));
    }
    expectUnexpected(() => parse({ ...food, sortOrder: "" }));
    expectUnexpected(() => parse({ ...food, [KEY]: "2000" }));
    expectUnexpected(() => parse({ ...food, "stage-uuid_categories": null }));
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

  test("запись приоритета в отчёт не попадает", () => {
    const changedData = { number: { valueFrom: null, valueTo: 1500, elementName: "Cross-list priority" } };
    expect(parseEvent({ ...page1.activities[8], changedData })).toBeNull();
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
