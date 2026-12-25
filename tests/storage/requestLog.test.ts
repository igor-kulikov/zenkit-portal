import { afterEach, beforeEach, expect, test, vi } from "vitest";
import { createRequestLog } from "../../src/storage/requestLog";

const STORAGE_NAME = "zenkit-portal.request-times";

beforeEach(() => localStorage.clear());
afterEach(() => vi.restoreAllMocks());

test("записанное время видно и другой вкладке", () => {
  const log = createRequestLog();
  expect(log.read()).toEqual([]);
  log.write([1, 2]);
  expect(log.read()).toEqual([1, 2]);
  expect(createRequestLog().read()).toEqual([1, 2]);
});

test.each(["не JSON", "{}", "null", '["1"]'])("испорченная запись «%s» не мешает работе", (value) => {
  localStorage.setItem(STORAGE_NAME, value);
  expect(createRequestLog().read()).toEqual([]);
});

test("если браузер отказывает в записи, время хранится в памяти", () => {
  const log = createRequestLog();
  log.write([1]);
  const setItem = vi.spyOn(Storage.prototype, "setItem").mockImplementation(() => {
    throw new DOMException("quota", "QuotaExceededError");
  });
  log.write([1, 2]);
  expect(log.read()).toEqual([1, 2]);

  setItem.mockRestore();
  log.write([1, 2, 3]);
  expect(createRequestLog().read()).toEqual([1, 2, 3]);
});
