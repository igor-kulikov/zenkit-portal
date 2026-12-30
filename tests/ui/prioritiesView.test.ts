import { afterEach, beforeEach, describe, expect, test, vi } from "vitest";
import type { PriorityState, SaveFailure } from "../../src/loading/priorityStore";
import type { Move, OpenTask, PrioritySnapshot, TodoFolder, TodoList } from "../../src/priorities/model";
import { applyMove } from "../../src/priorities/queue";
import { createPrioritiesView } from "../../src/ui/prioritiesView";
import type { PrioritiesView } from "../../src/ui/prioritiesView";
import type { ZenkitErrorReason } from "../../src/zenkit/errors";
import { open } from "../priorities/builders";
import { byText, clickButton, clickLink, hasButton, isDisabled } from "./screen";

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
const QUEUE = [open("a", 1, { title: "Купить краску" }), open("b", 2, { listId: 11 }), open("c", 3), open("d", 4)];
const WAITING = [open("x", null, { title: "Позвонить" }), open("y", null, { listId: 20 }), open("z", null, { listId: 20 })];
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
const numberOf = (index: number) => row(index).querySelector("input")!;
const control = (label: string) => view.element.querySelector<HTMLButtonElement>(`button[aria-label="${label}"]`)!;

/** Очередь построчно: номер, название, список. */
const queueLines = () =>
  rows().map((item) =>
    [item.querySelector("input")!.value, ...[...item.querySelector(".task-text")!.children].map((part) => part.textContent)].join(
      " | ",
    ),
  );

/** Видимая часть дерева построчно: название и количество, у задачи — название. */
function treeLines(root: Element = view.element.querySelector(".tree")!, indent = ""): string[] {
  return [...root.children].flatMap((item) => {
    const line = item.querySelector(":scope > details > summary, :scope > .branch");
    if (line === null) {
      return [`${indent}- ${item.querySelector(".title")!.textContent}`];
    }
    const details = item.querySelector<HTMLDetailsElement>(":scope > details");
    const name = [...line.children].map((part) => part.textContent).join(" ");
    const shown = `${indent}${name}${item.classList.contains("muted") ? " (приглушено)" : ""}`;
    return details?.open ? [shown, ...treeLines(details.querySelector("ul")!, `${indent}  `)] : [shown];
  });
}

const toggle = (name: string) => byText(view.element, ".branch-name", name)!.closest("summary")!.click();

function type(index: number, value: string, finish: "Enter" | "blur" = "Enter") {
  const input = numberOf(index);
  input.focus();
  input.value = value;
  if (finish === "Enter") {
    input.dispatchEvent(new KeyboardEvent("keydown", { key: "Enter", bubbles: true }));
  } else {
    input.blur();
  }
}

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
      "1 | Купить краску | Покупки",
      "2 | Задача b | Ремонт",
      "3 | Задача c | Покупки",
      "4 | Задача d | Покупки",
    ]);
    expect(row(0).querySelector("a")?.href).toBe("https://todo.zenkit.com/i/l10/a");
    expect(alerts()).toEqual([]);
    clickLink(view.element, "Zenkit key");
    expect(options.navigate).toHaveBeenCalledWith({ view: "settings" });
  });

  test("очередь пуста", () => {
    view.render(state([]));
    expect(text()).toContain("Priority queue 0 tasks");
    expect(text()).toContain(
      "The queue is empty. Drag your most important task here or click “Add to queue” next to it",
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
    expect(control("Move to top: Задача d").disabled).toBe(false);
  });

  test("обновление показанных данных: порядок прежний, действия отключены", () => {
    view.render(state());
    toggle("Огород");
    view.render(state(QUEUE, WAITING, { loading: true }));
    expect(text()).toContain("Loading data from Zenkit…");
    expect(text()).toContain("Data as of 09:05");
    expect(queueLines()).toHaveLength(4);
    const controls = view.element.querySelectorAll<HTMLButtonElement | HTMLInputElement>(".task-row button, .task-row input");
    expect(controls.length).toBeGreaterThan(0);
    expect([...controls].every(({ disabled }) => disabled)).toBe(true);
    expect(view.element.querySelectorAll(".handle:not(.disabled)")).toHaveLength(0);
    expect(isDisabled(view.element, "Refresh")).toBe(true);
    // Вид дерева можно менять и во время загрузки.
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
    expect(control("Move to top: Задача d").disabled).toBe(false);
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
    const named = state([open("a", 1, { title: html })], [open("x", null, { title: html })]);
    const folders = [folder(1, html, null, list(10, html, 1))];
    view.render({ ...named, snapshot: { ...named.snapshot!, folders, lists: folders[0]!.lists } });
    expect(view.element.querySelector("img")).toBeNull();
    expect(queueLines()).toEqual([`1 | ${html} | ${html}`]);
    expect(treeLines()[0]).toBe(`${html} 1`);
  });
});

describe("задача в очереди", () => {
  beforeEach(() => view.render(state()));

  test.each([
    ["Move to top: Задача c", { kind: "place", task: "c", after: null }],
    ["Move up: Задача b", { kind: "place", task: "b", after: null }],
    ["Move up: Задача c", { kind: "place", task: "c", after: "a" }],
    ["Move down: Купить краску", { kind: "place", task: "a", after: "b" }],
    ["Move down: Задача c", { kind: "place", task: "c", after: "d" }],
    ["Move to bottom: Купить краску", { kind: "place", task: "a", after: "d" }],
    ["Remove: Задача b", { kind: "remove", task: "b" }],
  ])("«%s»", (label, move) => {
    control(label).click();
    expect(options.onMove.mock.calls).toEqual([[move]]);
  });

  test("кнопки, которые ничего не изменят, отключены", () => {
    const disabledIn = (index: number) =>
      [...row(index).querySelectorAll("button")].filter((node) => node.disabled).map((node) => node.title);
    expect(disabledIn(0)).toEqual(["Move to top", "Move up"]);
    expect(disabledIn(1)).toEqual([]);
    expect(disabledIn(3)).toEqual(["Move down", "Move to bottom"]);
    view.render(state(QUEUE.slice(0, 1)));
    expect(disabledIn(0)).toEqual(["Move to top", "Move up", "Move down", "Move to bottom"]);
  });

  test("у значков нет текста, ручка скрыта от программ чтения с экрана", () => {
    expect([...row(0).querySelectorAll("button")].map((node) => node.textContent)).toEqual(["", "", "", "", ""]);
    expect(row(0).querySelector(".handle")?.getAttribute("aria-hidden")).toBe("true");
    expect(numberOf(0).ariaLabel).toBe("Position in queue: Купить краску");
  });

  test.each<[number, string, string | null]>([
    [3, "1", null],
    [3, "2", "a"],
    [0, "3", "c"],
    [0, " 4 ", "d"],
    [0, "999", "d"],
    [0, "99999999999999999999999", "d"],
  ])("номер: задача с индексом %i на место «%s»", (index, value, after) => {
    type(index, value);
    expect(options.onMove.mock.calls).toEqual([[{ kind: "place", task: QUEUE[index]!.shortId, after }]]);
  });

  test("номер принимается и при уходе с поля, но только один раз", () => {
    type(3, "1", "blur");
    expect(options.onMove).toHaveBeenCalledOnce();
    type(3, "1", "Enter");
    numberOf(3).blur();
    expect(options.onMove).toHaveBeenCalledTimes(2);
  });

  test.each(["", "0", "-1", "1.5", "1,5", "abc", "2"])("номер «%s» возвращается к прежнему", (value) => {
    type(1, value);
    expect(numberOf(1).value).toBe("2");
    expect(options.onMove).not.toHaveBeenCalled();
  });

  test("недописанный номер не пропадает, когда приходит результат сохранения", () => {
    const input = numberOf(2);
    input.focus();
    input.value = "";
    view.render(state(QUEUE, WAITING, { saving: "saved" }));
    expect(input.value).toBe("");
    expect(options.onMove).not.toHaveBeenCalled();
  });

  describe("щелчок сразу после ввода номера", () => {
    /** Нажатие мыши: фокус уходит с поля между `mousedown` и `click`. */
    const press = (target: HTMLElement, from: HTMLElement) => {
      target.dispatchEvent(new MouseEvent("mousedown", { bubbles: true }));
      from.blur();
    };
    const typing = (index: number, value: string) => {
      const input = numberOf(index);
      input.focus();
      input.value = value;
      return input;
    };

    test("пока кнопка мыши нажата, строки не сдвигаются; сначала действует номер, затем нажатая кнопка", () => {
      view.render(state());
      const input = typing(1, "4");
      press(control("Remove: Задача b"), input);
      expect(options.onMove).not.toHaveBeenCalled();
      control("Remove: Задача b").click();
      expect(options.onMove.mock.calls).toEqual([
        [{ kind: "place", task: "b", after: "d" }],
        [{ kind: "remove", task: "b" }],
      ]);
    });

    test("щелчка не последовало: номер действует после отпускания", () => {
      vi.useFakeTimers();
      view.render(state());
      const input = typing(1, "4");
      press(row(2), input);
      expect(options.onMove).not.toHaveBeenCalled();
      document.dispatchEvent(new MouseEvent("mouseup", { bubbles: true }));
      vi.runAllTimers();
      expect(options.onMove).toHaveBeenCalledExactlyOnceWith({ kind: "place", task: "b", after: "d" });
    });

    test("вместо щелчка браузер начал перетаскивать ссылку", () => {
      view.render(state());
      const input = typing(1, "4");
      press(row(2), input);
      document.dispatchEvent(new Event("dragstart", { bubbles: true }));
      expect(options.onMove).toHaveBeenCalledOnce();
    });
  });

  test("недописанный номер и фокус остаются, когда строка переезжает", () => {
    view.render(state());
    const input = numberOf(1);
    input.focus();
    input.value = "7";
    view.render(state([QUEUE[1]!, QUEUE[0]!, QUEUE[2]!, QUEUE[3]!]));
    expect(document.activeElement).toBe(input);
    expect(input.value).toBe("7");
    expect(options.onMove).not.toHaveBeenCalled();
  });

  test("если фокус вернуть нельзя, поле снова показывает настоящий номер", () => {
    view.render(state());
    const input = numberOf(1);
    input.focus();
    input.value = "7";
    view.render(state([QUEUE[1]!, QUEUE[0]!, QUEUE[2]!, QUEUE[3]!], WAITING, { loading: true }));
    view.render(state());
    input.focus();
    input.blur();
    expect(input.value).toBe("2");
    expect(options.onMove).not.toHaveBeenCalled();
  });

  test("после перемещения номера новые", () => {
    view.render(state([QUEUE[3]!, ...QUEUE.slice(0, 3)]));
    expect(queueLines().map((line) => line.slice(0, 5))).toEqual(["1 | З", "2 | К", "3 | З", "4 | З"]);
  });
});

describe("фокус после действия", () => {
  /** Как в портале: перемещение сразу видно на экране. */
  const live = (initial: OpenTask[]) => {
    let queue = initial;
    options.onMove.mockImplementation((move: Move) => {
      queue = applyMove(queue, [...queue, ...WAITING], move);
      view.render(state(queue, WAITING, { saving: "saving" }));
    });
    view.render(state(queue));
    return (fields: Partial<PriorityState>) => view.render(state(queue, WAITING, fields));
  };
  const focusedLabel = () => document.activeElement?.ariaLabel;
  const queueHeading = () => view.element.querySelector(".queue-column h2");
  const press = (label: string) => {
    control(label).focus();
    control(label).click();
  };
  afterEach(() => options.onMove.mockReset());

  test("остаётся на той же кнопке той же задачи, в том числе когда приходит результат сохранения", () => {
    const update = live(QUEUE);
    press("Move down: Купить краску");
    expect(queueLines()[1]).toContain("Купить краску");
    expect(focusedLabel()).toBe("Move down: Купить краску");
    update({ saving: "saved" });
    expect(focusedLabel()).toBe("Move down: Купить краску");
  });

  test("в браузере, который не ставит фокус на нажатую кнопку, тоже", () => {
    live(QUEUE);
    control("Move up: Задача c").click();
    expect(focusedLabel()).toBe("Move up: Задача c");
  });

  test.each([
    ["Move to top: Задача d", "Position in queue: Задача d"],
    ["Move up: Задача b", "Position in queue: Задача b"],
    ["Move to bottom: Купить краску", "Position in queue: Купить краску"],
  ])("«%s»: кнопка отключилась — поле номера", (label, expected) => {
    const update = live(QUEUE);
    press(label);
    expect(focusedLabel()).toBe(expected);
    update({ saving: "saved" });
    expect(focusedLabel()).toBe(expected);
  });

  test("номер, введённый с клавиатуры: фокус остаётся в поле", () => {
    live(QUEUE);
    type(0, "3");
    expect(focusedLabel()).toBe("Position in queue: Купить краску");
  });

  test("«Remove»: поле номера следующей задачи, а если её нет — заголовок очереди", () => {
    live(QUEUE.slice(0, 3));
    press("Remove: Задача b");
    expect(focusedLabel()).toBe("Position in queue: Задача c");
    press("Remove: Задача c");
    expect(document.activeElement).toBe(queueHeading());
    press("Remove: Купить краску");
    expect(queueLines()).toEqual([]);
    expect(document.activeElement).toBe(queueHeading());
  });

  test("сбой вернул задачу на прежнее место: фокус на ней", () => {
    live(QUEUE);
    press("Move to top: Задача d");
    view.render(state());
    expect(focusedLabel()).toBe("Position in queue: Задача d");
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

  test("фокус, который портал сам поставил в поле, не вызывает экранную клавиатуру, а нажатие — вызывает", () => {
    live(QUEUE);
    press("Move to top: Задача d");
    const input = document.activeElement as HTMLInputElement;
    expect(input.inputMode).toBe("none");
    input.dispatchEvent(new PointerEvent("pointerdown", { bubbles: true }));
    expect(input.inputMode).toBe("numeric");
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

  test("«Add to queue» ставит задачу последней", () => {
    view.render(state());
    toggle("Покупки");
    control("Add to queue: Позвонить").click();
    expect(options.onMove.mock.calls).toEqual([[{ kind: "place", task: "x", after: "d" }]]);
    view.render(state([]));
    control("Add to queue: Позвонить").click();
    expect(options.onMove).toHaveBeenLastCalledWith({ kind: "place", task: "x", after: null });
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
    ["gone", "The task “Купить краску” was closed, deleted, or moved to another list"],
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
  expect(control("Move to top: Задача c").disabled).toBe(false);
});
