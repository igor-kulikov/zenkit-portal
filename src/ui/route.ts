import { parseDate } from "../report/dayBounds";

export type ScreenRoute =
  /** `date` равна `null`, если в адресе её нет: это отчёт за сегодня, какой бы день ни наступил. */
  | { readonly view: "report"; readonly date: string | null }
  | { readonly view: "undated" }
  | { readonly view: "priorities" }
  | { readonly view: "settings" };

export type BadDate = "future" | "invalid";

export type Route = ScreenRoute | { readonly view: "bad-date"; readonly problem: BadDate };

/** Разбирает параметры адреса; `today` — сегодняшняя дата `ГГГГ-ММ-ДД`. */
export function parseRoute(search: string, today: string): Route {
  const params = new URLSearchParams(search);
  const view = params.get("view");
  if (view === "undated" || view === "priorities" || view === "settings") {
    return { view };
  }
  const text = params.get("date");
  if (view !== null || text === null) {
    return { view: "report", date: null };
  }
  const date = parseDate(text);
  if (date === null) {
    return { view: "bad-date", problem: "invalid" };
  }
  return date > today ? { view: "bad-date", problem: "future" } : { view: "report", date };
}

export function routeUrl(route: ScreenRoute): string {
  if (route.view !== "report") {
    return `./?view=${route.view}`;
  }
  return route.date === null ? "./" : `./?date=${route.date}`;
}
