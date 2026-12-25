import { beforeEach, expect, test } from "vitest";
import { deleteKey, loadKey, saveKey } from "../../src/storage/keyStore";

const STORAGE_NAME = "zenkit-portal.api-key";

beforeEach(() => localStorage.clear());

test("без сохранённого ключа возвращается null", () => {
  expect(loadKey()).toBeNull();
});

test("ключ сохраняется без пробелов и переводов строк по краям", () => {
  saveKey(" \r\n key-1 \n");
  expect(localStorage.getItem(STORAGE_NAME)).toBe("key-1");
  expect(loadKey()).toBe("key-1");
});

test("пустая запись не считается ключом", () => {
  localStorage.setItem(STORAGE_NAME, "  \n");
  expect(loadKey()).toBeNull();
});

test("удаление убирает только ключ портала", () => {
  localStorage.setItem("other", "1");
  saveKey("key-1");
  deleteKey();
  expect(loadKey()).toBeNull();
  expect(localStorage.getItem(STORAGE_NAME)).toBeNull();
  expect(localStorage.getItem("other")).toBe("1");
});
