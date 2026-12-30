import { createSession } from "../loading/session";
import type { PriorityState, PriorityStore } from "../loading/priorityStore";
import type { Session } from "../loading/session";
import { dayBounds, shiftDate } from "../report/dayBounds";
import { buildDayReport } from "../report/dayReport";
import { findUndated } from "../report/undated";
import { deleteKey, loadKey, onKeyChange, saveKey } from "../storage/keyStore";
import { createRequestLog } from "../storage/requestLog";
import { ZenkitError } from "../zenkit/errors";
import type { ZenkitErrorReason } from "../zenkit/errors";
import { createScheduler } from "../zenkit/scheduler";
import { dateOf } from "./dates";
import { syncChildren } from "./dom";
import { errorText } from "./errorText";
import { keyView } from "./keyView";
import { createPrioritiesView } from "./prioritiesView";
import type { PrioritiesView } from "./prioritiesView";
import { createReportView } from "./reportView";
import type { ReportState, ReportView } from "./reportView";
import { parseRoute, routeUrl } from "./route";
import type { ScreenRoute } from "./route";
import { createTabs } from "./tabs";
import type { Tab } from "./tabs";
import { undatedView } from "./undatedView";
import type { UndatedState } from "./undatedView";

/**
 * Сколько дней перед прошлой датой загружается вместе с ней. Загрузка каждого дня отдельно стоит около
 * 25 запросов, и на пятом-шестом дне листания портал ждал бы следующей минуты лимита Zenkit.
 */
const DAYS_IN_RESERVE = 7;

/** Более старые данные экрана приоритетов загружаются заново при возврате на него. */
const PRIORITIES_LIFETIME_MS = 5 * 60_000;

export interface AppOptions {
  readonly root: HTMLElement;
  readonly fetch: typeof globalThis.fetch;
  /** Текущее время в миллисекундах UTC. */
  readonly clock: () => number;
}

export function startApp({ root, fetch, clock }: AppOptions): void {
  const scheduler = createScheduler(createRequestLog());
  const sessionFor = (apiKey: string) => createSession({ apiKey, fetch, clock, scheduler });
  const savedSession = () => {
    const key = loadKey();
    return key === null ? null : sessionFor(key);
  };

  let session = savedSession();
  let reportView: ReportView | null = null;
  let prioritiesView: PrioritiesView | null = null;
  const tabs = createTabs(navigate);
  /** Отчёт, который открыт сейчас или был открыт последним: к нему возвращает вкладка. */
  let lastReport: ScreenRoute = { view: "report", date: null };
  /** Номер показанного экрана. По нему законченная загрузка узнаёт, что пользователь уже ушёл. */
  let screen = 0;
  /**
   * Сегодняшняя дата, с которой показан экран отчёта, и начало этого дня; `null`, если открыт другой экран.
   * По началу дня видно, что сменился часовой пояс.
   */
  let reportToday: { readonly date: string; readonly start: number } | null = null;
  let midnightTimer: ReturnType<typeof setTimeout> | undefined;

  function navigate(route: ScreenRoute): void {
    const url = new URL(routeUrl(route), document.baseURI).href;
    if (url !== location.href) {
      history.pushState(null, "", url);
    }
    show();
  }

  /** Ставит экран на страницу; `tab` — открытая вкладка, `null` — экран без вкладок. */
  function place(view: HTMLElement, tab: Tab | null): void {
    if (tab !== null) {
      tabs.show(tab, lastReport);
    }
    syncChildren(root, tab === null ? [view] : [tabs.element, view]);
  }

  /** Показывает экран, который соответствует адресу. */
  function show(): void {
    screen++;
    reportToday = null;
    const today = dateOf(clock());
    const route = parseRoute(location.search, today);
    if (session === null || route.view === "settings") {
      showKeyScreen(null);
    } else if (route.view === "undated") {
      void showUndated(session);
    } else if (route.view === "priorities") {
      showPriorities(session);
    } else {
      lastReport = route.view === "report" ? route : { view: "report", date: null };
      reportToday = { date: today, start: dayBounds(today).start };
      waitForMidnight();
      if (route.view === "bad-date") {
        renderReport({ status: "bad-date", problem: route.problem });
      } else {
        void showReport(session, route.date ?? today);
      }
    }
  }

  async function showReport({ cache }: Session, date: string): Promise<void> {
    const bounds = dayBounds(date);
    renderReport({ status: "loading", date });
    await whileShown(
      async () => {
        const loadFrom = date < dateOf(clock()) ? dayBounds(shiftDate(date, -DAYS_IN_RESERVE)).start : bounds.start;
        const snapshot = await cache.since(bounds.start, loadFrom);
        return { report: buildDayReport({ date, bounds, ...snapshot }), folders: snapshot };
      },
      (ready) => renderReport({ status: "ready", date, ...ready }),
      (reason) => renderReport({ status: "error", date, reason }),
    );
  }

  async function showUndated({ cache }: Session): Promise<void> {
    const render = (state: UndatedState) => place(undatedView({ state, navigate, onRetry: show }), "report");
    render({ status: "loading" });
    await whileShown(
      async (): Promise<UndatedState> => {
        const snapshot = await cache.all();
        return snapshot.failedLists.length > 0
          ? { status: "incomplete", failedLists: snapshot.failedLists }
          : { status: "ready", items: findUndated(snapshot), folders: snapshot };
      },
      render,
      (reason) => render({ status: "error", reason }),
    );
  }

  function showPriorities({ priorities }: Session): void {
    if (prioritiesView === null) {
      prioritiesView = createPrioritiesView({
        navigate,
        onMove: priorities.move,
        onRefresh: () => void priorities.load(),
        onDismiss: priorities.dismissFailure,
      });
      // Экран обновляется и тогда, когда открыта другая вкладка: сохранение там продолжается.
      priorities.subscribe(() => renderPriorities(priorities.state()));
    }
    prioritiesView.render(priorities.state());
    place(prioritiesView.element, "priorities");
    refreshPriorities(priorities);
  }

  /** Загружает данные экрана приоритетов, если их ещё нет или они устарели. */
  function refreshPriorities(priorities: PriorityStore): void {
    const { snapshot, loadError } = priorities.state();
    const isOld = snapshot !== null && clock() - snapshot.loadedAt > PRIORITIES_LIFETIME_MS;
    if (snapshot === null || isOld || loadError === "key-rejected") {
      void priorities.load({ automatic: true });
    }
  }

  const isPrioritiesShown = () => prioritiesView?.element.parentElement === root;

  function checkPriorities(): void {
    if (session !== null && isPrioritiesShown() && document.visibilityState === "visible") {
      refreshPriorities(session.priorities);
    }
  }

  function renderPriorities(state: PriorityState): void {
    prioritiesView?.render(state);
    if (state.loadError === "key-rejected" && isPrioritiesShown()) {
      screen++;
      showKeyScreen(errorText(state.loadError));
    }
  }

  /** Загружает данные и показывает результат, если экран за это время не сменился. */
  async function whileShown<T>(
    load: () => Promise<T>,
    onReady: (value: T) => void,
    onError: (reason: ZenkitErrorReason) => void,
  ): Promise<void> {
    const own = screen;
    let value: T;
    try {
      value = await load();
    } catch (error) {
      if (own === screen) {
        const reason = error instanceof ZenkitError ? error.reason : "unexpected";
        if (reason === "key-rejected") {
          screen++;
          reportToday = null;
          showKeyScreen(errorText(reason));
        } else {
          onError(reason);
        }
      }
      if (!(error instanceof ZenkitError)) {
        throw error;
      }
      return;
    }
    if (own === screen) {
      onReady(value);
    }
  }

  function renderReport(state: ReportState): void {
    reportView ??= createReportView({
      navigate: (route) => {
        const isToday = route.view === "report" && route.date === dateOf(clock());
        navigate(isToday ? { view: "report", date: null } : route);
      },
      onRefresh: () => {
        session?.cache.clear();
        show();
      },
      onRetry: show,
    });
    reportView.render(state, dateOf(clock()));
    place(reportView.element, "report");
  }

  function showKeyScreen(message: string | null): void {
    place(keyView({ hasSavedKey: session !== null, message, onSave, onDelete, navigate }), null);
  }

  async function onSave(input: string): Promise<string | null> {
    const key = input.trim();
    if (key === "") {
      return "Enter a key";
    }
    const own = screen;
    const candidate = sessionFor(key);
    try {
      await candidate.checkKey();
    } catch (error) {
      if (error instanceof ZenkitError) {
        return errorText(error.reason);
      }
      throw error;
    }
    // Пока ключ проверялся, пользователь мог уйти с экрана или удалить ключ.
    if (own !== screen) {
      return null;
    }
    saveKey(key);
    replaceSession(candidate);
    if (parseRoute(location.search, dateOf(clock())).view === "settings") {
      navigate({ view: "report", date: null });
    } else {
      show();
    }
    return null;
  }

  function onDelete(): void {
    deleteKey();
    replaceSession(null);
    show();
  }

  function replaceSession(next: Session | null): void {
    session?.close();
    session = next;
    // Прежние экраны содержат данные о задачах.
    reportView = null;
    prioritiesView = null;
  }

  /** Если наступил новый день или сменился часовой пояс, обновляет экран отчёта. */
  function checkDay(): void {
    if (reportToday === null || document.visibilityState !== "visible") {
      return;
    }
    const today = dateOf(clock());
    const zoneChanged = dayBounds(reportToday.date).start !== reportToday.start;
    const shown = parseRoute(location.search, reportToday.date);
    // Отчёт за день, который кончился ещё до загрузки, от смены дня не зависит, загружать его заново незачем.
    const isPast = shown.view === "report" && shown.date !== null && shown.date < reportToday.date;
    if (zoneChanged || (today !== reportToday.date && !isPast)) {
      show();
      return;
    }
    reportToday = { date: today, start: dayBounds(today).start };
    reportView?.setToday(today);
    waitForMidnight();
  }

  function waitForMidnight(): void {
    clearTimeout(midnightTimer);
    const now = clock();
    midnightTimer = setTimeout(checkDay, dayBounds(dateOf(now)).end - now);
  }

  /** Закрытое окно прервало бы сохранение порядка. */
  function confirmLeaving(event: BeforeUnloadEvent): void {
    if (session?.priorities.state().saving === "saving") {
      event.preventDefault();
    }
  }

  window.addEventListener("popstate", show);
  window.addEventListener("beforeunload", confirmLeaving);
  // Таймер полуночи не срабатывает вовремя, если устройство спало, поэтому день проверяется и при возврате.
  document.addEventListener("visibilitychange", checkDay);
  document.addEventListener("visibilitychange", checkPriorities);
  window.addEventListener("focus", checkDay);
  onKeyChange(() => {
    if (loadKey() !== (session?.apiKey ?? null)) {
      replaceSession(savedSession());
      show();
    }
  });
  show();
}
