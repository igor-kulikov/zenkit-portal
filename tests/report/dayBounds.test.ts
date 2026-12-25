import { describe, expect, test } from "vitest";
import { dayBounds, parseDate } from "../../src/report/dayBounds";

const HOUR = 3_600_000;

describe("dayBounds", () => {
  test.each([
    ["2026-12-25", "2026-12-24T23:00:00.000Z", 24],
    ["2026-07-01", "2026-06-30T22:00:00.000Z", 24],
    ["2026-03-29", "2026-03-28T23:00:00.000Z", 23],
    ["2026-10-25", "2026-10-24T22:00:00.000Z", 25],
    ["2026-12-31", "2026-12-30T23:00:00.000Z", 24],
  ])("%s начинается в %s и длится %i ч", (date, start, hours) => {
    const bounds = dayBounds(date);
    expect(new Date(bounds.start).toISOString()).toBe(start);
    expect((bounds.end - bounds.start) / HOUR).toBe(hours);
  });

  test("конец дня совпадает с началом следующего", () => {
    expect(dayBounds("2026-02-28").end).toBe(dayBounds("2026-03-01").start);
  });

  test("год меньше 100 не превращается в двадцатый век", () => {
    expect(new Date(dayBounds("0050-06-15").start).getFullYear()).toBe(50);
  });
});

describe("parseDate", () => {
  test.each(["2026-12-24", "2028-02-29"])("%s — дата", (text) => {
    expect(parseDate(text)).toBe(text);
  });

  test.each(["2026-02-30", "2026-02-29", "2026-13-01", "2026-00-10", "24.12.2026", "2026-1-2", " 2026-12-24", ""])(
    "«%s» не принимается",
    (text) => {
      expect(parseDate(text)).toBeNull();
    },
  );
});
