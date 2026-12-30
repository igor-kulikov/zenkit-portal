import { afterEach, beforeEach, describe, expect, test, vi } from "vitest";
import type { FolderData } from "../../src/priorities/tree";
import type { DayReport } from "../../src/report/model";
import { createReportView } from "../../src/ui/reportView";
import type { ReportState, ReportView } from "../../src/ui/reportView";
import type { ZenkitErrorReason } from "../../src/zenkit/errors";
import { byText, clickButton, clickLink, hasButton, isDisabled, outline, taskLinks } from "./screen";

const TODAY = "2026-12-25";
const DATE = "2026-12-24";
const at = (hours: number, minutes = 0) => new Date(2026, 11, 24, hours, minutes).getTime();

const list = (id: number, name: string, folderId: number, sortOrder = id) => ({
  id,
  shortId: `l${id}`,
  name,
  folderId,
  sortOrder,
});
/** «Ремонт» лежит в папке, вложенной в «Дом»; в «Работе» ничего не закрыто. */
const FOLDERS: FolderData = {
  folders: [
    { id: 1, name: "Работа", parentId: null, isFolder: true, sortOrder: 1, lists: [list(3, "Проект", 1)] },
    { id: 2, name: "Дом", parentId: null, isFolder: true, sortOrder: 2, lists: [list(1, "Покупки", 2)] },
    { id: 3, name: "Дача", parentId: 2, isFolder: true, sortOrder: 1, lists: [list(2, "Ремонт", 3)] },
  ],
  folderOrder: null,
};

const empty: DayReport = {
  date: DATE,
  lists: [],
  closedTaskCount: 0,
  closedSubtaskCount: 0,
  loadedAt: new Date(2026, 11, 25, 9, 5).getTime(),
  failedLists: [],
};

const full: DayReport = {
  ...empty,
  lists: [
    {
      listId: 1,
      shortId: "l1",
      name: "Покупки",
      tasks: [
        {
          shortId: "a",
          title: "Продукты",
          closed: false,
          closedAt: null,
          subtasks: [
            { text: "Хлеб", closedAt: at(9) },
            { text: "Сыр", closedAt: at(9, 30) },
          ],
        },
        { shortId: "b", title: "Подарок", closed: true, closedAt: at(18, 7), subtasks: [] },
      ],
    },
    {
      listId: 2,
      shortId: "l2",
      name: "Ремонт",
      tasks: [
        { shortId: "c", title: "Стены", closed: true, closedAt: null, subtasks: [{ text: "Краска", closedAt: at(0) }] },
      ],
    },
  ],
  closedTaskCount: 1,
  closedSubtaskCount: 3,
};

const options = { navigate: vi.fn(), onRefresh: vi.fn(), onRetry: vi.fn() };
let view: ReportView;

beforeEach(() => {
  vi.clearAllMocks();
  view = createReportView(options);
  document.body.replaceChildren(view.element);
});

function render(state: ReportState): HTMLElement {
  view.render(state, TODAY);
  return view.element;
}

const ready = (report: DayReport) => render({ status: "ready", date: DATE, report, folders: FOLDERS });
const text = () => view.element.textContent;
const input = () => view.element.querySelector("input")!;

function pickDate(value: string) {
  input().value = value;
  input().dispatchEvent(new Event("change"));
}

describe("выбор дня", () => {
  test("в поле выбранная дата, позже сегодняшней выбрать нельзя", () => {
    ready(empty);
    expect(input().value).toBe(DATE);
    expect(input().max).toBe(TODAY);
    expect(input().labels?.[0]?.textContent).toBe("Day");
  });

  test("выбор даты сразу открывает отчёт", () => {
    ready(empty);
    pickDate("2026-12-01");
    expect(options.navigate).toHaveBeenCalledWith({ view: "report", date: "2026-12-01" });
  });

  test("недописанный год и очищенное поле отчёт не открывают", () => {
    ready(empty);
    for (const value of ["0002-12-24", "0020-12-24", "0202-12-24", ""]) {
      pickDate(value);
    }
    expect(options.navigate).not.toHaveBeenCalled();
  });

  describe("набор с клавиатуры", () => {
    beforeEach(() => {
      vi.useFakeTimers();
      ready(empty);
    });
    afterEach(() => vi.useRealTimers());

    function type(...values: string[]) {
      for (const value of values) {
        input().dispatchEvent(new KeyboardEvent("keydown"));
        pickDate(value);
        vi.advanceTimersByTime(300);
      }
    }

    test("отчёт открывается один раз, после паузы", () => {
      type("2026-01-24", "2026-12-24", "2026-12-02", "2026-12-20");
      expect(options.navigate).not.toHaveBeenCalled();
      vi.advanceTimersByTime(700);
      expect(options.navigate.mock.calls).toEqual([[{ view: "report", date: "2026-12-20" }]]);
    });

    test("данные, пришедшие во время набора, не меняют поле", () => {
      type("2026-01-24");
      ready(full);
      expect(input().value).toBe("2026-01-24");
      vi.advanceTimersByTime(700);
      expect(options.navigate).toHaveBeenCalledWith({ view: "report", date: "2026-01-24" });
    });

    test("«Today» и уход с экрана отменяют набранное", () => {
      type("2026-01-24");
      clickButton(view.element, "Today");
      vi.advanceTimersByTime(700);
      expect(options.navigate.mock.calls).toEqual([[{ view: "report", date: null }]]);
      expect(input().value).toBe(DATE);

      type("2026-01-24");
      view.element.remove();
      vi.advanceTimersByTime(700);
      expect(options.navigate).toHaveBeenCalledOnce();
    });

    test("соседний день отсчитывается от набранной даты, если её видно в поле", () => {
      type("2026-12-10");
      input().dispatchEvent(new Event("blur"));
      clickButton(view.element, "Previous day");
      vi.advanceTimersByTime(700);
      expect(options.navigate.mock.calls).toEqual([[{ view: "report", date: "2026-12-09" }]]);
    });

    test("от набранной сегодняшней даты «Next day» не уходит в будущее", () => {
      type(TODAY);
      clickButton(view.element, "Next day");
      expect(options.navigate.mock.calls).toEqual([[{ view: "report", date: TODAY }]]);
    });

    test("после набора дата из календаря открывается сразу", () => {
      type("2026-01-24");
      input().dispatchEvent(new Event("pointerdown"));
      pickDate("2026-12-03");
      expect(options.navigate.mock.calls).toEqual([[{ view: "report", date: "2026-12-03" }]]);
      vi.advanceTimersByTime(700);
      expect(options.navigate).toHaveBeenCalledOnce();
    });

    test("после возврата на экран в поле снова дата показанного отчёта", () => {
      type("2026-01-24");
      view.element.remove();
      vi.advanceTimersByTime(700);
      ready(empty);
      expect(input().value).toBe(DATE);
    });

    test("дата позже сегодняшней ждёт, пока допишут год", () => {
      type("2026-12-30");
      vi.advanceTimersByTime(5_000);
      expect(options.navigate).not.toHaveBeenCalled();
      expect(input().value).toBe("2026-12-30");
      type("2025-12-30");
      vi.advanceTimersByTime(700);
      expect(options.navigate.mock.calls).toEqual([[{ view: "report", date: "2025-12-30" }]]);
    });

    test.each(["0202-12-24", "2026-12-30", ""])("«%s» заменяется прежней датой, когда поле теряет фокус", (value) => {
      type(value);
      input().dispatchEvent(new Event("blur"));
      expect(input().value).toBe(DATE);
    });
  });

  test.each([
    ["2026-12-24", "2026-12-23", "2026-12-25"],
    ["2026-12-01", "2026-11-30", "2026-12-02"],
    ["2026-01-01", "2025-12-31", "2026-01-02"],
    ["2025-12-31", "2025-12-30", "2026-01-01"],
    ["2026-03-29", "2026-03-28", "2026-03-30"],
    ["2026-03-30", "2026-03-29", "2026-03-31"],
    ["1999-12-31", "1999-12-30", "2000-01-01"],
  ])("соседние дни для %s — %s и %s", (date, previous, next) => {
    render({ status: "loading", date });
    clickButton(view.element, "Previous day");
    expect(options.navigate).toHaveBeenLastCalledWith({ view: "report", date: previous });
    clickButton(view.element, "Next day");
    expect(options.navigate).toHaveBeenLastCalledWith({ view: "report", date: next });
  });

  test("для сегодняшней даты «Next day» отключён, пока не наступит новый день", () => {
    render({ status: "loading", date: TODAY });
    expect(isDisabled(view.element, "Next day")).toBe(true);
    expect(isDisabled(view.element, "Previous day")).toBe(false);
    view.setToday("2026-12-26");
    expect(isDisabled(view.element, "Next day")).toBe(false);

    view.render({ status: "loading", date: "2026-12-26" }, "2026-12-26");
    expect(isDisabled(view.element, "Next day")).toBe(true);
    view.render({ status: "loading", date: DATE }, "2026-12-26");
    expect(isDisabled(view.element, "Next day")).toBe(false);
  });

  test("«Today» открывает отчёт без даты в адресе", () => {
    ready(empty);
    clickButton(view.element, "Today");
    expect(options.navigate).toHaveBeenCalledWith({ view: "report", date: null });
  });

  test("поле даты не теряет фокус, когда меняется день и приходят данные", () => {
    ready(empty);
    input().focus();
    render({ status: "loading", date: "2026-12-01" });
    expect(document.activeElement).toBe(input());
    expect(input().value).toBe("2026-12-01");
  });
});

describe("отчёт", () => {
  test("дата с днём недели и время данных", () => {
    ready(full);
    expect(view.element.querySelector("h1")?.textContent).toBe("Thursday, 24 December 2026");
    expect(text()).toContain("Data as of 09:05");
    clickButton(view.element, "Refresh");
    expect(options.onRefresh).toHaveBeenCalledOnce();
  });

  test.each([
    [3, 5, "Completed: 3 tasks and 5 subtasks"],
    [3, 0, "Completed: 3 tasks and 0 subtasks"],
    [0, 1, "Completed: 0 tasks and 1 subtask"],
  ])("количество: %i и %i", (closedTaskCount, closedSubtaskCount, total) => {
    ready({ ...full, closedTaskCount, closedSubtaskCount });
    expect(view.element.querySelector("h1 + .total")?.textContent).toBe(total);
  });

  test("количество видно и в неполном отчёте", () => {
    ready({ ...full, failedLists: ["Дача"] });
    expect(text()).toContain("Completed: 1 task and 3 subtasks");
  });

  test("количества нет при загрузке, ошибке, неверной дате и пустом дне", () => {
    const states: ReportState[] = [
      { status: "loading", date: DATE },
      { status: "error", date: DATE, reason: "unavailable" },
      { status: "bad-date", problem: "invalid" },
      { status: "ready", date: DATE, report: empty, folders: FOLDERS },
      { status: "ready", date: DATE, report: { ...empty, failedLists: ["Дача"] }, folders: FOLDERS },
    ];
    for (const state of states) {
      ready(full);
      expect(text()).toContain("Completed:");
      render(state);
      expect(text()).not.toContain("Completed:");
    }
  });

  test("списки, задачи и подзадачи; задача-заголовок приглушена и без времени", () => {
    ready(full);
    expect(outline(view.element)).toEqual([
      "[Дом]",
      "[Дача]",
      "# Ремонт",
      "(Стены completed)",
      "- ✓ Краска 00:00",
      "# Покупки",
      "(Продукты open)",
      "- ✓ Хлеб 09:00",
      "- ✓ Сыр 09:30",
      "✓ Подарок 18:07",
    ]);
    expect(view.element.querySelector("[role=alert]")).toBeNull();
  });

  test("название задачи открывает её в Zenkit в новой вкладке, подзадачи — без ссылок", () => {
    ready(full);
    expect(taskLinks(view.element)).toEqual([
      ["Стены", "https://todo.zenkit.com/i/l2/c"],
      ["Продукты", "https://todo.zenkit.com/i/l1/a"],
      ["Подарок", "https://todo.zenkit.com/i/l1/b"],
    ]);
    const link = view.element.querySelector<HTMLAnchorElement>(".completed a.title")!;
    expect([link.target, link.rel]).toEqual(["_blank", "noopener noreferrer"]);
  });

  test("HTML в названиях выводится как текст", () => {
    const html = "<img src=x onerror=alert(1)>";
    const task = { shortId: "x", title: html, closed: true, closedAt: at(1), subtasks: [{ text: html, closedAt: at(1) }] };
    const folder = { ...FOLDERS.folders[1]!, name: html, lists: [list(1, html, 2)] };
    const report = { ...empty, lists: [{ listId: 1, shortId: "l1", name: html, tasks: [task] }], failedLists: [html] };
    render({ status: "ready", date: DATE, report, folders: { folders: [folder], folderOrder: null } });
    expect(view.element.querySelector("img")).toBeNull();
    expect(text()?.split(html)).toHaveLength(6);
  });

  test("ссылки на другие экраны", () => {
    ready(full);
    clickLink(view.element, "Items without a closing date");
    expect(options.navigate).toHaveBeenLastCalledWith({ view: "undated" });
    clickLink(view.element, "Zenkit key");
    expect(options.navigate).toHaveBeenLastCalledWith({ view: "settings" });
  });
});

describe("дерево", () => {
  const branch = (name: string) => byText<HTMLElement>(view.element, ".branch-name", name)!;
  const details = (name: string) => branch(name).closest("details")!;
  const openBranches = () =>
    ["Дом", "Дача", "Ремонт", "Покупки"].filter((name) => details(name).open).join(" ");
  /** Браузер сообщает о раскрытии не сразу. */
  const settled = () => new Promise((resolve) => setTimeout(resolve, 5));

  test("название списка — ссылка на него в Zenkit To Do, название папки — нет", () => {
    ready(full);
    expect(["Дом", "Дача", "Ремонт", "Покупки"].map((name) => branch(name).getAttribute("href"))).toEqual([
      null,
      null,
      "https://todo.zenkit.com/c/l2",
      "https://todo.zenkit.com/c/l1",
    ]);
    expect(branch("Покупки")).toMatchObject({ target: "_blank", rel: "noopener noreferrer" });
  });

  test("количество закрытых задач у папки вместе с вложенными; если закрыты только подзадачи, его нет", () => {
    ready(full);
    const count = (name: string) => branch(name).parentElement!.querySelector(".count")?.textContent;
    expect(["Дом", "Дача", "Ремонт", "Покупки"].map(count)).toEqual(["1", undefined, undefined, "1"]);
  });

  test("порядок папок — как в To Do", () => {
    const work = { listId: 3, shortId: "l3", name: "Проект", tasks: full.lists[0]!.tasks };
    const folders = (folderOrder: number[]) => {
      render({ status: "ready", date: DATE, report: { ...full, lists: [work, ...full.lists] }, folders: { ...FOLDERS, folderOrder } });
      return outline(view.element).filter((line) => line.startsWith("["));
    };
    expect(folders([1, 2])).toEqual(["[Работа]", "[Дом]", "[Дача]"]);
    expect(folders([2, 1])).toEqual(["[Дом]", "[Дача]", "[Работа]"]);
  });

  test("сначала всё раскрыто; «Collapse All» сворачивает, «Expand All» раскрывает", () => {
    ready(full);
    expect(openBranches()).toBe("Дом Дача Ремонт Покупки");
    clickButton(view.element, "Collapse All");
    expect(openBranches()).toBe("");
    clickButton(view.element, "Expand All");
    expect(openBranches()).toBe("Дом Дача Ремонт Покупки");
  });

  test("свёрнутое остаётся свёрнутым после обновления, но не у другого дня", async () => {
    ready(full);
    details("Дача").open = false;
    await settled();
    render({ status: "loading", date: DATE });
    ready(full);
    expect(openBranches()).toBe("Дом Ремонт Покупки");

    details("Дача").open = true;
    details("Покупки").open = false;
    await settled();
    ready(full);
    expect(openBranches()).toBe("Дом Дача Ремонт");

    render({ status: "ready", date: "2026-12-23", report: full, folders: FOLDERS });
    expect(openBranches()).toBe("Дом Дача Ремонт Покупки");
  });

  test("если ничего не закрыто, дерева и кнопок нет", () => {
    ready(empty);
    expect(view.element.querySelector(".tree")).toBeNull();
    expect(hasButton(view.element, "Expand All")).toBe(false);
  });
});

describe("состояния", () => {
  test("ничего не закрыто", () => {
    ready(empty);
    expect(text()).toContain("No completed tasks on this day");
    expect(view.element.querySelector("[role=alert]")).toBeNull();
  });

  test("неполный отчёт", () => {
    ready({ ...full, failedLists: ["Дача", "folder “Старое”"] });
    const alert = view.element.querySelector("[role=alert]")!;
    expect(alert.querySelector("p")?.textContent).toBe("The report is incomplete. These lists were not loaded:");
    expect([...alert.querySelectorAll("li")].map((item) => item.textContent)).toEqual(["Дача", "folder “Старое”"]);
    expect(outline(view.element)).toHaveLength(10);
  });

  test("неполный отчёт без закрытых задач", () => {
    ready({ ...empty, failedLists: ["Дача"] });
    expect(text()).toContain("The report is incomplete");
    expect(text()).toContain("No completed tasks in the loaded lists");
    expect(text()).not.toContain("No completed tasks on this day");
  });

  test("загрузка: выбор дня работает, прежних данных нет", () => {
    ready(full);
    render({ status: "loading", date: "2026-12-01" });
    expect(text()).toContain("Loading data from Zenkit…");
    expect(text()).toContain("Tuesday, 1 December 2026");
    expect(text()).not.toContain("Подарок");
    expect(text()).not.toContain("Data as of");
    expect(hasButton(view.element, "Today")).toBe(true);
  });

  test.each([
    ["future", "A future date cannot be selected"],
    ["invalid", "The date must be in YYYY-MM-DD format"],
  ] as const)("неверная дата в адресе: %s", (problem, message) => {
    ready(full);
    render({ status: "bad-date", problem });
    expect(view.element.querySelector("[role=alert]")?.textContent).toBe(message);
    expect(view.element.querySelector("h1")).toBeNull();
    expect(input().value).toBe("");
    expect(hasButton(view.element, "Today")).toBe(true);
    expect(isDisabled(view.element, "Previous day")).toBe(true);
    expect(isDisabled(view.element, "Next day")).toBe(true);
    expect(text()).not.toContain("Подарок");
  });

  test.each<[ZenkitErrorReason, string]>([
    ["offline", "No internet connection"],
    ["unavailable", "Could not get data from Zenkit: the service is not responding"],
    ["rejected", "Could not get data from Zenkit: the request was rejected"],
    ["unexpected", "Could not get data from Zenkit: the response format has changed"],
  ])("ошибка загрузки: %s", (reason, message) => {
    render({ status: "error", date: DATE, reason });
    expect(view.element.querySelector("[role=alert] p")?.textContent).toBe(message);
    expect(text()).toContain("Thursday, 24 December 2026");
    expect(text()).not.toContain("закрытых задач нет");
    clickButton(view.element, "Retry");
    expect(options.onRetry).toHaveBeenCalledOnce();
  });
});
