import { beforeEach, expect, test } from "vitest";
import { requestLog } from "../../src/storage/requestLog";

const STORAGE_NAME = "zenkit-portal.request-times";

beforeEach(() => localStorage.clear());

test("записанное время читается", () => {
  expect(requestLog.read()).toEqual([]);
  requestLog.write([1, 2]);
  expect(requestLog.read()).toEqual([1, 2]);
});

test.each(["не JSON", "{}", "null", '["1"]'])("испорченная запись «%s» не мешает работе", (value) => {
  localStorage.setItem(STORAGE_NAME, value);
  expect(requestLog.read()).toEqual([]);
});
