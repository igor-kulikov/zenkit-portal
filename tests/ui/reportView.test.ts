import { afterEach, beforeEach, describe, expect, test, vi } from "vitest";
import type { DayReport } from "../../src/report/model";
import { createReportView } from "../../src/ui/reportView";
import type { ReportState, ReportView } from "../../src/ui/reportView";
import type { ZenkitErrorReason } from "../../src/zenkit/errors";
import { clickButton, clickLink, hasButton, isDisabled, outline, taskLinks } from "./screen";

const TODAY = "2026-12-25";
const DATE = "2026-12-24";
const at = (hours: number, minutes = 0) => new Date(2026, 11, 24, hours, minutes).getTime();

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

const ready = (report: DayReport) => render({ status: "ready", date: DATE, report });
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
      { status: "ready", date: DATE, report: empty },
      { status: "ready", date: DATE, report: { ...empty, failedLists: ["Дача"] } },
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
      "# Покупки",
      "(Продукты open)",
      "- ✓ Хлеб 09:00",
      "- ✓ Сыр 09:30",
      "✓ Подарок 18:07",
      "# Ремонт",
      "(Стены completed)",
      "- ✓ Краска 00:00",
    ]);
    expect(view.element.querySelector("[role=alert]")).toBeNull();
  });

  test("название задачи открывает её в Zenkit в новой вкладке, подзадачи — без ссылок", () => {
    ready(full);
    expect(taskLinks(view.element)).toEqual([
      ["Продукты", "https://todo.zenkit.com/i/l1/a"],
      ["Подарок", "https://todo.zenkit.com/i/l1/b"],
      ["Стены", "https://todo.zenkit.com/i/l2/c"],
    ]);
    const link = view.element.querySelector<HTMLAnchorElement>(".list a")!;
    expect([link.target, link.rel]).toEqual(["_blank", "noopener noreferrer"]);
  });

  test("HTML в названиях выводится как текст", () => {
    const html = "<img src=x onerror=alert(1)>";
    const task = { shortId: "x", title: html, closed: true, closedAt: at(1), subtasks: [{ text: html, closedAt: at(1) }] };
    ready({ ...empty, lists: [{ listId: 1, shortId: "l1", name: html, tasks: [task] }], failedLists: [html] });
    expect(view.element.querySelector("img")).toBeNull();
    expect(text()?.split(html)).toHaveLength(5);
  });

  test("ссылки на другие экраны", () => {
    ready(full);
    clickLink(view.element, "Items without a closing date");
    expect(options.navigate).toHaveBeenLastCalledWith({ view: "undated" });
    clickLink(view.element, "Zenkit key");
    expect(options.navigate).toHaveBeenLastCalledWith({ view: "settings" });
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
    expect(outline(view.element)).toHaveLength(8);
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
