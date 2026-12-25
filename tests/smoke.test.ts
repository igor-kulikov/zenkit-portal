import { expect, test } from "vitest";

test("в тестах действует часовой пояс Europe/Berlin", () => {
  expect(Intl.DateTimeFormat().resolvedOptions().timeZone).toBe("Europe/Berlin");
  expect(new Date(2026, 6, 1).toISOString()).toBe("2026-06-30T22:00:00.000Z");
  expect(new Date(2026, 11, 25).toISOString()).toBe("2026-12-24T23:00:00.000Z");
});
