import { createCache } from "../loading/cache";
import type { Cache } from "../loading/cache";
import { dayBounds } from "../report/dayBounds";
import { buildDayReport } from "../report/dayReport";
import { findUndated } from "../report/undated";
import { deleteKey, loadKey, saveKey } from "../storage/keyStore";
import { createApi } from "../zenkit/api";
import type { Api } from "../zenkit/api";
import { ZenkitError } from "../zenkit/errors";
import type { ZenkitErrorReason } from "../zenkit/errors";
import { createHttp } from "../zenkit/http";
import { dateOf } from "./dates";
import { errorText } from "./errorText";
import { keyView } from "./keyView";
import { createReportView } from "./reportView";
import type { ReportState, ReportView } from "./reportView";
import { parseRoute, routeUrl } from "./route";
import type { ScreenRoute } from "./route";
import { undatedView } from "./undatedView";
import type { UndatedState } from "./undatedView";

export interface AppOptions {
  readonly root: HTMLElement;
  readonly fetch: typeof globalThis.fetch;
  /** Текущее время в миллисекундах UTC. */
  readonly clock: () => number;
}

/** Всё, что относится к одному ключу. При смене или удалении ключа выбрасывается целиком. */
interface Session {
  readonly api: Api;
  readonly cache: Cache;
}

export function startApp({ root, fetch, clock }: AppOptions): void {
  const savedKey = loadKey();
  let session = savedKey === null ? null : createSession(savedKey);
  let reportView: ReportView | null = null;
  /** Номер показанного экрана. По нему законченная загрузка узнаёт, что пользователь уже ушёл. */
  let screen = 0;
  /** Сегодняшняя дата, с которой показан экран отчёта; `null`, если открыт другой экран. */
  let reportToday: string | null = null;

  function createSession(key: string): Session {
    const sleep = (ms: number) => new Promise<void>((resolve) => setTimeout(resolve, ms));
    const api = createApi(createHttp({ apiKey: key, fetch, sleep }));
    return { api, cache: createCache(api, clock) };
  }

  function navigate(route: ScreenRoute): void {
    const url = new URL(routeUrl(route), document.baseURI).href;
    if (url !== location.href) {
      history.pushState(null, "", url);
    }
    show();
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
    } else {
      reportToday = today;
      if (route.view === "bad-date") {
        renderReport({ status: "bad-date", problem: route.problem }, today);
      } else {
        void showReport(session, route.date ?? today, today);
      }
    }
  }

  async function showReport({ cache }: Session, date: string, today: string): Promise<void> {
    const bounds = dayBounds(date);
    renderReport({ status: "loading", date }, today);
    await whileShown(
      async () => {
        const snapshot = await cache.since(bounds.start);
        return buildDayReport({ date, bounds, ...snapshot });
      },
      (report) => renderReport({ status: "ready", date, report }, today),
      (reason) => renderReport({ status: "error", date, reason }, today),
    );
  }

  async function showUndated({ cache }: Session): Promise<void> {
    const render = (state: UndatedState) => root.replaceChildren(undatedView({ state, navigate, onRetry: show }));
    render({ status: "loading" });
    await whileShown(
      async (): Promise<UndatedState> => {
        const snapshot = await cache.all();
        return snapshot.failedLists.length > 0
          ? { status: "incomplete", failedLists: snapshot.failedLists }
          : { status: "ready", items: findUndated(snapshot) };
      },
      render,
      (reason) => render({ status: "error", reason }),
    );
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

  function renderReport(state: ReportState, today: string): void {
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
    reportView.render(state, today);
    if (reportView.element.parentElement !== root) {
      root.replaceChildren(reportView.element);
    }
  }

  function showKeyScreen(message: string | null): void {
    root.replaceChildren(
      keyView({ hasSavedKey: session !== null, message, onSave, onDelete, navigate }),
    );
  }

  async function onSave(input: string): Promise<string | null> {
    const key = input.trim();
    if (key === "") {
      return "Введите ключ";
    }
    const own = screen;
    const candidate = createSession(key);
    try {
      await candidate.api.checkKey();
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
    forgetData();
    session = candidate;
    if (parseRoute(location.search, dateOf(clock())).view === "settings") {
      navigate({ view: "report", date: null });
    } else {
      show();
    }
    return null;
  }

  function onDelete(): void {
    deleteKey();
    forgetData();
    session = null;
    show();
  }

  /** Убирает из памяти данные о задачах; прежний экран отчёта тоже их содержит. */
  function forgetData(): void {
    session?.cache.clear();
    reportView = null;
  }

  window.addEventListener("popstate", show);
  document.addEventListener("visibilitychange", () => {
    const newDay = reportToday !== null && reportToday !== dateOf(clock());
    if (document.visibilityState === "visible" && newDay) {
      show();
    }
  });
  show();
}
