import { expect, test } from "vitest";
import { dateOf, dayText, timeText } from "../../src/ui/dates";

test("дата берётся по местному времени", () => {
  expect(dateOf(Date.UTC(2026, 11, 24, 22, 59))).toBe("2026-12-24");
  expect(dateOf(Date.UTC(2026, 11, 24, 23, 0))).toBe("2026-12-25");
  expect(dateOf(new Date(2026, 0, 5).getTime())).toBe("2026-01-05");
});

test("день с днём недели", () => {
  expect(dayText("2026-12-24")).toBe("Thursday, 24 December 2026");
  expect(dayText("2026-03-01")).toBe("Sunday, 1 March 2026");
});

test("после смены часового пояса день и время считаются по новому", () => {
  expect(dayText("2026-12-24")).toBe("Thursday, 24 December 2026");
  process.env.TZ = "Asia/Vladivostok";
  try {
    expect(dayText("2026-12-24")).toBe("Thursday, 24 December 2026");
    expect(timeText(Date.UTC(2026, 11, 24, 8, 5))).toBe("18:05");
  } finally {
    process.env.TZ = "Europe/Berlin";
  }
});

test("время местное, с нулями впереди, полночь — 00:00", () => {
  expect(timeText(Date.UTC(2026, 11, 24, 8, 5))).toBe("09:05");
  expect(timeText(Date.UTC(2026, 11, 24, 23, 0))).toBe("00:00");
  expect(timeText(Date.UTC(2026, 6, 1, 18, 30))).toBe("20:30");
});
