import { afterEach, beforeEach, describe, expect, test, vi } from "vitest";
import type { PriorityState, SaveFailure } from "../../src/loading/priorityStore";
import type { Move, OpenTask, PrioritySnapshot, TodoFolder, TodoList } from "../../src/priorities/model";
import { applyMove } from "../../src/priorities/queue";
import { createPrioritiesView } from "../../src/ui/prioritiesView";
import type { PrioritiesView } from "../../src/ui/prioritiesView";
import type { ZenkitErrorReason } from "../../src/zenkit/errors";
import { open } from "../priorities/builders";
import { byText, clickButton, clickLink, dragTask, hasButton, isDisabled } from "./screen";

const list = (id: number, name: string, folderId: number): TodoList => ({
  id,
  shortId: `l${id}`,
  name,
  folderId,
  sortOrder: id,
});
const folder = (id: number, name: string, parentId: number | null, ...lists: TodoList[]): TodoFolder => ({
  id,
  name,
  parentId,
  isFolder: true,
  sortOrder: id,
  lists,
});
const FOLDERS = [
  folder(1, "Дом", null, list(10, "Покупки", 1), list(11, "Ремонт", 1)),
  folder(2, "Дача", 1, list(20, "Огород", 2)),
];
const QUEUE = [open("a", 1, { title: "Купить краску", subtasks: ["Белую", "Серую"] }), open("b", 2, { listId: 11 }), open("c", 3), open("d", 4)];
const WAITING = [open("x", null, { title: "Позвонить", subtasks: ["Найти номер"] }), open("y", null, { listId: 20 }), open("z", null, { listId: 20 })];
const LOADED_AT = new Date(2026, 11, 25, 9, 5).getTime();

function state(queue: OpenTask[] = QUEUE, waiting = WAITING, fields: Partial<PriorityState> = {}): PriorityState {
  const snapshot: PrioritySnapshot = {
    folders: FOLDERS,
    folderOrder: null,
    lists: FOLDERS.flatMap((item) => item.lists),
    fields: new Map(),
    tasks: [...queue, ...waiting],
    closedTasks: [],
    failedLists: [],
    loadedAt: LOADED_AT,
  };
  return { snapshot, queue, waiting, loading: false, loadError: null, saving: "unchanged", failure: null, ...fields };
}
const withFailedLists = (current: PriorityState, ...failedLists: string[]): PriorityState => ({
  ...current,
  snapshot: { ...current.snapshot!, failedLists },
});
const nothing = { snapshot: null, queue: [], waiting: [] };

const options = { navigate: vi.fn(), onMove: vi.fn(), onRefresh: vi.fn(), onDismiss: vi.fn() };
let view: PrioritiesView;

beforeEach(() => {
  vi.clearAllMocks();
  view = createPrioritiesView(options);
  document.body.replaceChildren(view.element);
});
afterEach(() => vi.useRealTimers());

const text = () => view.element.textContent;
const alerts = () => [...view.element.querySelectorAll("[role=alert]")].map((node) => node.textContent);
const rows = () => [...view.element.querySelectorAll<HTMLElement>(".queue-row")];
const row = (index: number) => rows()[index]!;
const control = (label: string) => view.element.querySelector<HTMLButtonElement>(`button[aria-label="${label}"]`)!;

/** Очередь построчно: название, путь к списку. */
const queueLines = () =>
  rows().map((item) => [...item.querySelector(".task-text")!.children].map((part) => part.textContent).join(" | "));
/** Раскрытые подзадачи. */
const subtasksOf = (title: string) =>
  [...byText(view.element, ".title", title)!.closest(".task-row")!.querySelectorAll(".task-subtasks li")].map(
    (item) => item.textContent,
  );

/** Видимая часть дерева построчно: название и количество, у задачи — название. */
function treeLines(root: Element = view.element.querySelector(".tree")!, indent = ""): string[] {
  return [...root.children].flatMap((item) => {
    const line = item.querySelector(":scope > details > summary, :scope > .branch");
    if (line === null) {
      return [`${indent}- ${item.querySelector(".title")!.textContent}`];
    }
    const details = item.querySelector<HTMLDetailsElement>(":scope > details");
    const name = [...line.children].map((part) => part.textContent).filter(Boolean).join(" ");
    const shown = `${indent}${name}${item.classList.contains("muted") ? " (приглушено)" : ""}`;
    return details?.open ? [shown, ...treeLines(details.querySelector("ul")!, `${indent}  `)] : [shown];
  });
}

const toggle = (name: string) => byText(view.element, ".branch-name", name)!.closest("summary")!.click();

describe("состояния", () => {
  test("первая загрузка: через 15 секунд — почему она долгая", () => {
    vi.useFakeTimers();
    view.render(state([], [], { ...nothing, loading: true }));
    expect(view.element.querySelector("h1")?.textContent).toBe("Task priorities");
    expect(text()).toContain("Loading data from Zenkit…");
    vi.advanceTimersByTime(14_999);
    expect(text()).not.toContain("до минуты");
    vi.advanceTimersByTime(1);
    expect(text()).toContain("This may take up to a minute: Zenkit limits the number of requests");

    view.render(state());
    expect(view.element.querySelector(".loading")).toBeNull();
    view.render(state(QUEUE, WAITING, { loading: true }));
    expect(text()).not.toContain("до минуты");
  });

  test.each<[ZenkitErrorReason, string]>([
    ["offline", "No internet connection"],
    ["unavailable", "Could not get data from Zenkit: the service is not responding"],
    ["rejected", "Could not get data from Zenkit: the request was rejected"],
    ["forbidden", "Could not get data from Zenkit: the request was rejected"],
    ["unexpected", "Could not get data from Zenkit: the response format has changed"],
  ])("первая загрузка не удалась: %s", (reason, message) => {
    view.render(state([], [], { ...nothing, loadError: reason }));
    expect(view.element.querySelector("[role=alert] p")?.textContent).toBe(message);
    expect(hasButton(view.element, "Refresh")).toBe(false);
    clickButton(view.element, "Retry");
    expect(options.onRefresh).toHaveBeenCalledOnce();
  });

  test("данные загружены: очередь, дерево и ссылка на ключ", () => {
    view.render(state());
    expect([...view.element.querySelectorAll("h2")].map((node) => node.textContent)).toEqual([
      "Priority queue 4 tasks",
      "No priority 3 tasks",
    ]);
    expect(queueLines()).toEqual([
      "Купить краску | Дом › Покупки",
      "Задача b | Дом › Ремонт",
      "Задача c | Дом › Покупки",
      "Задача d | Дом › Покупки",
    ]);
    expect(row(0).querySelector("a")?.href).toBe("https://todo.zenkit.com/i/l10/a");
    expect(alerts()).toEqual([]);
    clickLink(view.element, "Zenkit key");
    expect(options.navigate).toHaveBeenCalledWith({ view: "settings" });
  });

  test("очередь пуста", () => {
    view.render(state([]));
    expect(text()).toContain("Priority queue 0 tasks");
    expect(view.element.querySelector(".queue-column .note")?.textContent).toBe(
      "The queue is empty. Drag your most important task here",
    );
  });

  test("все открытые задачи в очереди", () => {
    view.render(state(QUEUE, []));
    expect(text()).toContain("All open tasks are already in the queue");
    expect(view.element.querySelector(".tree")).toBeNull();
  });

  test("открытых задач нет: загружено всё или не всё", () => {
    view.render(state([], []));
    expect(text()).toContain("No open tasks");
    expect(view.element.querySelector("h2")).toBeNull();
    expect(alerts()).toEqual([]);

    view.render(withFailedLists(state([], []), "Дача"));
    expect(text()).toContain("No open tasks in the loaded lists");
    expect(alerts()[0]).toContain("The data is incomplete");
  });

  test("загружены не все списки: с задачами можно работать", () => {
    view.render(withFailedLists(state(), "Дача", "Проект"));
    const alert = view.element.querySelector("[role=alert]")!;
    expect(alert.querySelector("p")?.textContent).toBe("The data is incomplete. These lists were not loaded:");
    expect([...alert.querySelectorAll("li")].map((node) => node.textContent)).toEqual(["Дача", "Проект"]);
    expect(alert.lastElementChild?.textContent).toBe(
      "Tasks from these lists are still in the queue and will appear once the lists load",
    );
    expect(control("Remove: Задача d").disabled).toBe(false);
  });

  test("обновление показанных данных: порядок прежний, действия отключены", () => {
    view.render(state());
    toggle("Огород");
    view.render(state(QUEUE, WAITING, { loading: true }));
    expect(text()).toContain("Loading data from Zenkit…");
    expect(text()).toContain("Data as of 09:05");
    expect(queueLines()).toHaveLength(4);
    const controls = view.element.querySelectorAll<HTMLButtonElement>("button.remove");
    expect(controls).toHaveLength(4);
    expect([...controls].every(({ disabled }) => disabled)).toBe(true);
    expect(view.element.querySelectorAll(".handle:not(.disabled)")).toHaveLength(0);
    expect(isDisabled(view.element, "Refresh")).toBe(true);
    // Смотреть подзадачи и менять вид дерева можно и во время загрузки.
    expect(control("Subtasks (2): Купить краску").disabled).toBe(false);
    expect(isDisabled(view.element, "Collapse All")).toBe(false);
    expect(isDisabled(view.element, "Expand All")).toBe(false);
    view.render(state());
    expect(view.element.querySelectorAll(".handle.disabled")).toHaveLength(0);
    expect(isDisabled(view.element, "Refresh")).toBe(false);
  });

  test("обновить не удалось: порядок и время прежние, с задачами можно работать", () => {
    view.render(state(QUEUE, WAITING, { loadError: "unavailable" }));
    expect(alerts()).toEqual(["Could not get data from Zenkit: the service is not respondingRetry"]);
    expect(text()).toContain("Data as of 09:05");
    expect(control("Remove: Задача d").disabled).toBe(false);
    clickButton(view.element, "Retry");
    expect(options.onRefresh).toHaveBeenCalledOnce();
  });

  test("строка сохранения появляется после первого изменения", () => {
    const line = () => view.element.querySelector("[aria-live=polite]")!;
    view.render(state());
    expect(line().textContent).toBe("");
    const region = line();
    view.render(state(QUEUE, WAITING, { saving: "saving" }));
    expect(line().textContent).toBe("Saving…");
    view.render(state(QUEUE, WAITING, { saving: "saved" }));
    expect(line().textContent).toBe("Order saved");
    // Область та же, иначе программа чтения с экрана не заметила бы изменения.
    expect(line()).toBe(region);
  });

  test("HTML в названиях задачи, списка и папки выводится как текст", () => {
    const html = "<img src=x onerror=alert(1)>";
    const named = state([open("a", 1, { title: html, subtasks: [html] })], [open("x", null, { title: html })]);
    const folders = [folder(1, html, null, list(10, html, 1))];
    view.render({ ...named, snapshot: { ...named.snapshot!, folders, lists: folders[0]!.lists } });
    control(`Subtasks (1): ${html}`).click();
    expect(subtasksOf(html)).toEqual([html]);
    expect(view.element.querySelector("img")).toBeNull();
    expect(queueLines()).toEqual([`${html} | ${html} › ${html}`]);
    expect(treeLines()[0]).toBe(`${html} 1`);
  });
});

describe("задача в очереди", () => {
  beforeEach(() => view.render(state()));

  test("есть только ручка, подзадачи и «Remove»: ни номера, ни кнопок перемещения", () => {
    expect(view.element.querySelector("input")).toBeNull();
    expect([...row(0).querySelectorAll("button")].map((node) => node.title)).toEqual(["Subtasks", "Remove"]);
    expect([...row(1).querySelectorAll("button")].map((node) => node.title)).toEqual(["Remove"]);
    expect(row(0).querySelector(".handle")?.getAttribute("aria-hidden")).toBe("true");
  });

  test("под названием — папки сверху вниз и список", () => {
    view.render(state([open("deep", 1, { listId: 20 }), open("lost", 2, { listId: 999 })]));
    expect(queueLines()).toEqual(["Задача deep | Дом › Дача › Огород", "Задача lost"]);
    expect([...row(0).querySelectorAll(".folder-name")].map((name) => name.textContent)).toEqual(["Дом", "Дача"]);
    expect(row(0).querySelector(".list-name")).toMatchObject({
      textContent: "Огород",
      href: "https://todo.zenkit.com/c/l20",
      target: "_blank",
      rel: "noopener noreferrer",
    });
    expect(row(0).querySelectorAll(".folder-name a")).toHaveLength(0);
  });

  test("папку переименовали или переложили: путь новый", () => {
    const current = state([open("deep", 1, { listId: 20 })]);
    const folders = [FOLDERS[0]!, { ...FOLDERS[1]!, name: "Участок", parentId: null }];
    view.render({ ...current, snapshot: { ...current.snapshot!, folders } });
    expect(queueLines()).toEqual(["Задача deep | Участок › Огород"]);
  });

  test("«Remove» убирает задачу из очереди", () => {
    control("Remove: Задача b").click();
    expect(options.onMove.mock.calls).toEqual([[{ kind: "remove", task: "b" }]]);
  });

  test.each<[string, number, string | null]>([
    ["Задача c", 1, null],
    ["Задача d", 2, "a"],
    ["Купить краску", 4, "d"],
  ])("перетаскивание: «%s» на место %i", (title, place, after) => {
    const { shortId } = QUEUE.find((task) => task.title === title)!;
    dragTask(view.element, title, place);
    expect(options.onMove.mock.calls).toEqual([[{ kind: "place", task: shortId, after }]]);
  });
});

describe("подзадачи", () => {
  test("сначала свёрнуты, раскрываются и сворачиваются нажатием — в очереди и в дереве", () => {
    view.render(state());
    toggle("Покупки");
    for (const [title, label, subtasks] of [
      ["Купить краску", "Subtasks (2): Купить краску", ["Белую", "Серую"]],
      ["Позвонить", "Subtasks (1): Позвонить", ["Найти номер"]],
    ] as const) {
      expect(control(label).textContent).toBe(String(subtasks.length));
      for (const shown of [false, true, false]) {
        expect(control(label).ariaExpanded).toBe(String(shown));
        expect(subtasksOf(title)).toEqual(shown ? subtasks : []);
        control(label).click();
      }
    }
    expect(options.onMove).not.toHaveBeenCalled();
  });

  test("без невыполненных подзадач кнопки нет", () => {
    view.render(state());
    expect(control("Subtasks (0): Задача b")).toBeNull();
    control("Subtasks (2): Купить краску").click();
    view.render(state([{ ...QUEUE[0]!, subtasks: [] }, ...QUEUE.slice(1)]));
    expect(control("Subtasks (0): Купить краску")).toBeNull();
    expect(subtasksOf("Купить краску")).toEqual([]);
  });

  test("выбор пользователя остаётся после обновления и перемещения между деревом и очередью, фокус на кнопке", () => {
    view.render(state());
    const button = control("Subtasks (2): Купить краску");
    button.focus();
    button.click();
    const changed = { ...QUEUE[0]!, subtasks: ["Серую", "Чёрную", "Синюю"] };
    view.render(state([QUEUE[1]!, changed]));
    expect(subtasksOf("Купить краску")).toEqual(["Серую", "Чёрную", "Синюю"]);
    expect(document.activeElement).toBe(button);
    view.render(state([QUEUE[1]!], [{ ...changed, priority: null }]));
    toggle("Покупки");
    expect(subtasksOf("Купить краску")).toEqual(["Серую", "Чёрную", "Синюю"]);

    control("Subtasks (3): Купить краску").click();
    view.render(state([QUEUE[1]!], [{ ...changed, priority: null }]));
    expect(subtasksOf("Купить краску")).toEqual([]);
  });

  test("«Collapse All» и «Expand All» подзадачи не меняют ни в дереве, ни в очереди", () => {
    view.render(state());
    clickButton(view.element, "Collapse All");
    clickButton(view.element, "Expand All");
    expect(subtasksOf("Позвонить")).toEqual([]);
    expect(subtasksOf("Купить краску")).toEqual([]);

    control("Subtasks (1): Позвонить").click();
    control("Subtasks (2): Купить краску").click();
    clickButton(view.element, "Collapse All");
    clickButton(view.element, "Expand All");
    expect(subtasksOf("Позвонить")).toEqual(["Найти номер"]);
    expect(subtasksOf("Купить краску")).toEqual(["Белую", "Серую"]);
  });
});

describe("фокус", () => {
  const focusedLabel = () => document.activeElement?.ariaLabel;
  const queueHeading = () => view.element.querySelector(".queue-column h2");
  afterEach(() => options.onMove.mockReset());

  test("«Remove»: та же кнопка следующей задачи, а если её нет — заголовок очереди", () => {
    let queue = QUEUE.slice(0, 3);
    options.onMove.mockImplementation((move: Move) => {
      queue = applyMove(queue, [...queue, ...WAITING], move);
      view.render(state(queue, WAITING, { saving: "saving" }));
    });
    view.render(state(queue));
    // Safari сам не ставит фокус на нажатую кнопку, `click()` — тоже.
    control("Remove: Задача b").click();
    expect(focusedLabel()).toBe("Remove: Задача c");
    view.render(state(queue, WAITING, { saving: "saved" }));
    expect(focusedLabel()).toBe("Remove: Задача c");
    control("Remove: Задача c").click();
    expect(document.activeElement).toBe(queueHeading());
    control("Remove: Купить краску").click();
    expect(queueLines()).toEqual([]);
    expect(document.activeElement).toBe(queueHeading());
  });

  test("строку переставили: фокус остаётся на её кнопке", () => {
    view.render(state());
    control("Remove: Задача b").focus();
    view.render(state([QUEUE[2]!, QUEUE[3]!, QUEUE[1]!, QUEUE[0]!]));
    expect(focusedLabel()).toBe("Remove: Задача b");
  });

  test("фокус вне очереди не переходит в неё", () => {
    view.render(state());
    const refresh = byText<HTMLButtonElement>(view.element, "button", "Refresh")!;
    refresh.focus();
    view.render(state(QUEUE.slice(1)));
    expect(document.activeElement).toBe(refresh);
    refresh.blur();
    view.render(state());
    expect(document.activeElement).toBe(document.body);
  });
});

describe("дерево", () => {
  test("папки раскрыты, списки свёрнуты, пустые приглушены", () => {
    view.render(state());
    expect(treeLines()).toEqual(["Дом 3", "  Дача 2", "    Огород 2", "  Покупки 1", "  Ремонт 0 (приглушено)"]);
  });

  test("раскрытое и свёрнутое остаётся после действия и обновления", () => {
    view.render(state());
    toggle("Огород");
    expect(treeLines()).toContain("      - Задача y");
    toggle("Огород");
    toggle("Покупки");
    toggle("Дача");
    const lines = ["Дом 3", "  Дача 2", "  Покупки 1", "    - Позвонить", "  Ремонт 0 (приглушено)"];
    expect(treeLines()).toEqual(lines);
    view.render(state(QUEUE, WAITING, { loading: true }));
    view.render(state());
    expect(treeLines()).toEqual(lines);
    // Все задачи списка ушли в очередь и вернулись.
    view.render(state([...QUEUE, ...WAITING], []));
    view.render(state());
    expect(treeLines()).toEqual(lines);
  });

  test("«Collapse All» и «Expand All» действуют на все папки и списки, и это остаётся после обновления", () => {
    view.render(state());
    clickButton(view.element, "Expand All");
    const expanded = [
      "Дом 3",
      "  Дача 2",
      "    Огород 2",
      "      - Задача y",
      "      - Задача z",
      "  Покупки 1",
      "    - Позвонить",
      "  Ремонт 0 (приглушено)",
    ];
    expect(treeLines()).toEqual(expanded);
    view.render(state());
    expect(treeLines()).toEqual(expanded);

    clickButton(view.element, "Collapse All");
    expect(treeLines()).toEqual(["Дом 3"]);
    view.render(state());
    toggle("Дом");
    // Вложенные папки и списки тоже свёрнуты.
    expect(treeLines()).toEqual(["Дом 3", "  Дача 2", "  Покупки 1", "  Ремонт 0 (приглушено)"]);
  });

  test("без дерева кнопок «Collapse All» и «Expand All» нет", () => {
    view.render(state(QUEUE, []));
    expect(hasButton(view.element, "Collapse All")).toBe(false);
    expect(hasButton(view.element, "Expand All")).toBe(false);
  });

  test("пустой список не раскрывается", () => {
    view.render(state());
    expect(byText(view.element, ".branch-name", "Ремонт")!.closest("details > ul > li > div")).not.toBeNull();
    expect(byText(view.element, ".branch-name", "Ремонт")!.closest("summary")).toBeNull();
  });

  test("кнопки «Add to queue» нет: задача попадает в очередь перетаскиванием", () => {
    view.render(state());
    toggle("Покупки");
    expect(view.element.querySelector(".tree")!.textContent).not.toContain("Add to queue");
    dragTask(view.element, "Позвонить", 5);
    expect(options.onMove.mock.calls).toEqual([[{ kind: "place", task: "x", after: "d" }]]);
    view.render(state([]));
    dragTask(view.element, "Позвонить", 1);
    expect(options.onMove).toHaveBeenLastCalledWith({ kind: "place", task: "x", after: null });
  });

  test("название списка, в том числе пустого, — ссылка на него в Zenkit To Do, название папки — нет", () => {
    view.render(state());
    const names = [...view.element.querySelectorAll<HTMLElement>(".branch-name")];
    expect(names.map((name) => [name.textContent, name.getAttribute("href")])).toEqual([
      ["Дом", null],
      ["Дача", null],
      ["Огород", "https://todo.zenkit.com/c/l20"],
      ["Покупки", "https://todo.zenkit.com/c/l10"],
      ["Ремонт", "https://todo.zenkit.com/c/l11"],
    ]);
    expect(byText<HTMLAnchorElement>(view.element, "a", "Покупки")).toMatchObject({
      target: "_blank",
      rel: "noopener noreferrer",
    });
  });

  test("название — ссылка на задачу", () => {
    view.render(state());
    toggle("Огород");
    expect(byText<HTMLAnchorElement>(view.element, "a", "Задача y")?.href).toBe("https://todo.zenkit.com/i/l20/y");
  });
});

describe("сбой сохранения", () => {
  const failure = (fields: Partial<SaveFailure>): SaveFailure => ({
    reason: "unavailable",
    listName: "Дом",
    titles: ["Купить краску", "Позвонить врачу"],
    unread: false,
    ...fields,
  });
  const show = (fields: Partial<SaveFailure>) => view.render(state(QUEUE, WAITING, { failure: failure(fields) }));

  test.each<[SaveFailure["reason"], string]>([
    ["forbidden", "Zenkit does not allow changes to the list “Дом”, so its tasks cannot be prioritized"],
    [
      "wrong-type",
      "In the list “Дом”, the field “Cross-list priority” is not a number field. Rename it or make it a number field in Zenkit",
    ],
    ["gone", "The task “Купить краску” was completed, deleted, or moved to another list"],
    ["offline", "Order not saved: no internet connection"],
    ["unavailable", "Order not saved: Zenkit is not responding"],
    ["rejected", "Order not saved: Zenkit rejected the request"],
    ["unexpected", "Order not saved: the Zenkit response format has changed"],
  ])("%s", (reason, message) => {
    show({ reason });
    const lines = [...view.element.querySelectorAll(".toast [role=alert] p")].map((node) => node.textContent);
    expect(lines).toEqual([message, "Changes not saved for tasks: “Купить краску”, “Позвонить врачу”"]);
  });

  test("прочитать задачи тоже не удалось", () => {
    show({ unread: true });
    expect(alerts()[0]).toContain("Click “Refresh” to see the order saved in Zenkit");
  });

  test("«Close» есть, «Retry» нет", () => {
    show({});
    expect(hasButton(view.element, "Retry")).toBe(false);
    clickButton(view.element, "Close");
    expect(options.onDismiss).toHaveBeenCalledOnce();
    view.render(state());
    expect(alerts()).toEqual([]);
  });

  test("сообщение не произносится повторно при каждом обновлении экрана", () => {
    const same = failure({});
    view.render(state(QUEUE, WAITING, { failure: same }));
    const [message] = view.element.querySelectorAll("[role=alert]");
    view.render(state(QUEUE, WAITING, { failure: same }));
    expect(view.element.querySelector("[role=alert]")).toBe(message);
  });
});

test("пока идёт сохранение, «Refresh» отключена, а перемещать можно", () => {
  view.render(state(QUEUE, WAITING, { saving: "saving" }));
  expect(isDisabled(view.element, "Refresh")).toBe(true);
  expect(control("Remove: Задача c").disabled).toBe(false);
});
