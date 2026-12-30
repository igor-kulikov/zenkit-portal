import { shiftDate } from "../report/dayBounds";
import type { DayReport, ListSection, TaskEntry } from "../report/model";
import type { ZenkitErrorReason } from "../zenkit/errors";
import { dayText, timeText } from "./dates";
import { alertBox, button, el, loadingBox, nameList, screenLink, taskLink } from "./dom";
import type { Navigate } from "./dom";
import { errorText } from "./errorText";
import { subtasksText, tasksText } from "./plurals";
import type { BadDate } from "./route";

export type ReportState =
  | { readonly status: "loading"; readonly date: string }
  | { readonly status: "ready"; readonly date: string; readonly report: DayReport }
  | { readonly status: "error"; readonly date: string; readonly reason: ZenkitErrorReason }
  | { readonly status: "bad-date"; readonly problem: BadDate };

export interface ReportView {
  readonly element: HTMLElement;
  render(state: ReportState, today: string): void;
  /** Меняет самую позднюю дату, которую можно выбрать. */
  setToday(today: string): void;
}

export interface ReportViewOptions {
  readonly navigate: Navigate;
  /** Загрузить данные заново. */
  readonly onRefresh: () => void;
  readonly onRetry: () => void;
}

/**
 * Более ранние даты поле не открывает: пока год вводят с клавиатуры, браузер по очереди сообщает
 * о годах 0002, 0020 и 0202, и на каждый портал загружал бы всю историю.
 */
const MIN_DATE = "2000-01-01";

/** Браузер сообщает о каждой набранной цифре, поэтому дату с клавиатуры портал открывает после паузы. */
const TYPING_PAUSE_MS = 700;

const badDateTexts: Readonly<Record<BadDate, string>> = {
  future: "A future date cannot be selected",
  invalid: "The date must be in YYYY-MM-DD format",
};

/** Экран создаётся один раз и обновляется через `render`, чтобы поле даты не теряло фокус при вводе. */
export function createReportView({ navigate, onRefresh, onRetry }: ReportViewOptions): ReportView {
  const dateInput = el("input", { type: "date", id: "report-date", min: MIN_DATE });
  /** Дата показанного отчёта; в поле в это время может быть недописанная. */
  let shownDate = "";
  let typing = false;
  let typingTimer: ReturnType<typeof setTimeout> | undefined;

  const openPicked = () => {
    // Пока таймер ждал, пользователь мог перейти на другой экран.
    if (dateInput.isConnected && dateInput.value >= MIN_DATE && dateInput.value !== shownDate) {
      navigate({ view: "report", date: dateInput.value });
    }
  };
  const showInField = (date: string) => {
    clearTimeout(typingTimer);
    shownDate = date;
    if (dateInput.value !== date) {
      dateInput.value = date;
    }
  };
  const openToday = () => {
    showInField(shownDate);
    navigate({ view: "report", date: null });
  };
  // Набранная дата вне этих границ не дописана: например, год ещё не введён.
  const inRange = () => dateInput.value >= MIN_DATE && dateInput.value <= dateInput.max;
  const openNeighbour = (days: 1 | -1) => {
    // Набранную дату портал открывает после паузы, но пользователь считает дни от той, которую видит в поле.
    const date = shiftDate(inRange() ? dateInput.value : shownDate, days);
    showInField(shownDate);
    navigate({ view: "report", date: date > dateInput.max ? dateInput.max : date });
  };
  const previousButton = button("Previous day", () => openNeighbour(-1));
  const nextButton = button("Next day", () => openNeighbour(1));

  dateInput.addEventListener("keydown", () => (typing = true));
  dateInput.addEventListener("pointerdown", () => (typing = false));
  dateInput.addEventListener("change", () => {
    clearTimeout(typingTimer);
    if (!typing) {
      openPicked();
    } else if (inRange()) {
      typingTimer = setTimeout(openPicked, TYPING_PAUSE_MS);
    }
  });
  dateInput.addEventListener("blur", () => {
    if (!inRange()) {
      showInField(shownDate);
    }
  });

  const content = el("div", { className: "report" });
  const element = el(
    "section",
    { className: "screen" },
    el(
      "div",
      { className: "day-picker" },
      el("label", { htmlFor: dateInput.id }, "Day"),
      dateInput,
      previousButton,
      nextButton,
      button("Today", openToday),
    ),
    content,
    el(
      "nav",
      { className: "links" },
      screenLink("Items without a closing date", { view: "undated" }, navigate),
      screenLink("Zenkit key", { view: "settings" }, navigate),
    ),
  );

  function contentOf(state: ReportState): Node[] {
    if (state.status === "bad-date") {
      return [alertBox(el("p", {}, badDateTexts[state.problem]))];
    }
    const heading = el("h1", {}, dayText(state.date));
    switch (state.status) {
      case "loading":
        return [heading, loadingBox()];
      case "error":
        return [heading, alertBox(el("p", {}, errorText(state.reason)), button("Retry", onRetry))];
      case "ready":
        return [heading, ...reportContent(state.report, onRefresh)];
    }
  }

  function setToday(today: string): void {
    // Любое изменение поля прерывает набор с клавиатуры, поэтому без нужды оно не меняется.
    if (dateInput.max !== today) {
      dateInput.max = today;
    }
    updateButtons();
  }

  /** Если дата в адресе неверна, соседних дней нет. */
  function updateButtons(): void {
    previousButton.disabled = shownDate === "";
    nextButton.disabled = shownDate === "" || shownDate >= dateInput.max;
  }

  return {
    element,
    setToday,
    render(state, today) {
      const date = state.status === "bad-date" ? "" : state.date;
      setToday(today);
      // Экран возвращают на страницу — в поле могла остаться дата, набранная перед уходом.
      if (shownDate !== date || date === "" || !element.isConnected) {
        showInField(date);
        updateButtons();
      }
      content.replaceChildren(...contentOf(state));
    },
  };
}

function reportContent(report: DayReport, onRefresh: () => void): Node[] {
  const incomplete = report.failedLists.length > 0;
  const nodes: Node[] = [];
  if (report.lists.length > 0) {
    const total = `Completed: ${tasksText(report.closedTaskCount)} and ${subtasksText(report.closedSubtaskCount)}`;
    nodes.push(el("p", { className: "total" }, total));
  }
  nodes.push(
    el(
      "div",
      { className: "data-time" },
      el("span", {}, `Data as of ${timeText(report.loadedAt)}`),
      button("Refresh", onRefresh),
    ),
  );
  if (incomplete) {
    nodes.push(
      alertBox(el("p", {}, "The report is incomplete. These lists were not loaded:"), nameList(report.failedLists)),
    );
  }
  if (report.lists.length === 0) {
    const text = incomplete ? "No completed tasks in the loaded lists" : "No completed tasks on this day";
    nodes.push(el("p", { className: "empty" }, text));
  }
  nodes.push(...report.lists.map(listSection));
  return nodes;
}

function listSection(list: ListSection): HTMLElement {
  return el(
    "section",
    { className: "list" },
    el("h2", {}, list.name),
    el("ul", { className: "tasks" }, ...list.tasks.map((task) => taskItem(task, list.shortId))),
  );
}

function taskItem(task: TaskEntry, listShortId: string): HTMLElement {
  const title = taskLink(task.title, listShortId, task.shortId);
  const line =
    task.closedAt === null
      ? el(
          "div",
          { className: "item heading-only" },
          title,
          el("span", { className: "state" }, task.closed ? "completed" : "open"),
        )
      : closedItem(title, task.closedAt);
  const subtasks = task.subtasks.map(({ text, closedAt }) =>
    el("li", {}, closedItem(el("span", { className: "title" }, text), closedAt)),
  );
  return el("li", {}, line, subtasks.length > 0 ? el("ul", { className: "subtasks" }, ...subtasks) : null);
}

function closedItem(title: HTMLElement, closedAt: number): HTMLElement {
  return el(
    "div",
    { className: "item closed" },
    el("span", { className: "mark", ariaHidden: "true" }, "✓"),
    title,
    el("time", { dateTime: new Date(closedAt).toISOString() }, timeText(closedAt)),
  );
}
