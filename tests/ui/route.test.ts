import { describe, expect, test } from "vitest";
import { parseRoute, routeUrl } from "../../src/ui/route";
import type { ScreenRoute } from "../../src/ui/route";

const TODAY = "2026-12-25";

const screens: [string, ScreenRoute][] = [
  ["./", { view: "report", date: null }],
  ["./?date=2026-12-24", { view: "report", date: "2026-12-24" }],
  ["./?view=undated", { view: "undated" }],
  ["./?view=priorities", { view: "priorities" }],
  ["./?view=settings", { view: "settings" }],
];

describe.each(screens)("%s", (url, route) => {
  test("адрес → экран", () => expect(parseRoute(url.slice(2), TODAY)).toEqual(route));
  test("экран → адрес", () => expect(routeUrl(route)).toBe(url));
});

test("сегодняшняя дата разрешена, завтрашняя — нет", () => {
  expect(parseRoute("?date=2026-12-25", TODAY)).toEqual({ view: "report", date: TODAY });
  expect(parseRoute("?date=2026-12-26", TODAY)).toEqual({ view: "bad-date", problem: "future" });
});

test.each(["2026-02-30", "24.12.2026", "вчера", ""])("неверная дата «%s»", (date) => {
  expect(parseRoute(`?date=${date}`, TODAY)).toEqual({ view: "bad-date", problem: "invalid" });
});

test("неизвестный view открывает отчёт за сегодня", () => {
  expect(parseRoute("?view=week", TODAY)).toEqual({ view: "report", date: null });
  expect(parseRoute("?view=week&date=2026-12-01", TODAY)).toEqual({ view: "report", date: null });
});
