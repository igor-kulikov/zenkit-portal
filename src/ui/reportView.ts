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
  future: "Нельзя выбрать будущую дату",
  invalid: "Дата должна быть в формате ГГГГ-ММ-ДД",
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
  const previousButton = button("Предыдущий день", () => openNeighbour(-1));
  const nextButton = button("Следующий день", () => openNeighbour(1));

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
      el("label", { htmlFor: dateInput.id }, "День"),
      dateInput,
      previousButton,
      nextButton,
      button("Сегодня", openToday),
    ),
    content,
    el(
      "nav",
      { className: "links" },
      screenLink("Элементы без даты закрытия", { view: "undated" }, navigate),
      screenLink("Ключ Zenkit", { view: "settings" }, navigate),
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
        return [heading, alertBox(el("p", {}, errorText(state.reason)), button("Повторить", onRetry))];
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
    const total = `Закрыто: ${tasksText(report.closedTaskCount)} и ${subtasksText(report.closedSubtaskCount)}`;
    nodes.push(el("p", { className: "total" }, total));
  }
  nodes.push(
    el(
      "div",
      { className: "data-time" },
      el("span", {}, `Данные получены в ${timeText(report.loadedAt)}`),
      button("Обновить", onRefresh),
    ),
  );
  if (incomplete) {
    nodes.push(
      alertBox(el("p", {}, "Отчёт неполный. Не загружены списки:"), nameList(report.failedLists)),
    );
  }
  if (report.lists.length === 0) {
    const text = incomplete ? "В загруженных списках закрытых задач нет" : "За этот день закрытых задач нет";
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
          el("span", { className: "state" }, task.closed ? "закрыта" : "открыта"),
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
