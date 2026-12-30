import { expect, test, vi } from "vitest";
import type { FolderData } from "../../src/priorities/tree";
import type { UndatedItem } from "../../src/report/model";
import { undatedView } from "../../src/ui/undatedView";
import type { UndatedState } from "../../src/ui/undatedView";
import { clickButton, clickLink, hasButton, outline, taskLinks } from "./screen";

const navigate = vi.fn();
const onRetry = vi.fn();
const show = (state: UndatedState) => undatedView({ state, navigate, onRetry });

const list = (id: number) => ({ id, shortId: `l${id}`, name: `Список ${id}`, folderId: 1, sortOrder: id });
const FOLDERS: FolderData = {
  folders: [{ id: 1, name: "Дом", parentId: null, isFolder: true, sortOrder: 1, lists: [list(1), list(2), list(3)] }],
  folderOrder: null,
};

const item = (listId: number, taskShortId: string, subtaskText: string | null): UndatedItem => ({
  listId,
  listShortId: `l${listId}`,
  listName: `Список ${listId}`,
  taskShortId,
  taskTitle: `Задача ${taskShortId}`,
  subtaskText,
});

test("заголовок, пояснение и ссылка видны в любом состоянии", () => {
  const states: UndatedState[] = [
    { status: "loading" },
    { status: "ready", items: [], folders: FOLDERS },
    { status: "incomplete", failedLists: ["Дача"] },
    { status: "error", reason: "offline" },
  ];
  for (const state of states) {
    const view = show(state);
    expect(view.querySelector("h1")?.textContent).toBe("Completed items without a date");
    expect(view.textContent).toContain("Zenkit does not store when they were completed");
    clickLink(view, "Back to report");
    expect(navigate).toHaveBeenLastCalledWith({ view: "report", date: null });
  }
});

test("загрузка предупреждает, что ждать придётся долго", () => {
  const view = show({ status: "loading" });
  expect(view.textContent).toContain("Loading data from Zenkit…");
  expect(view.textContent).toContain("This will take 1–2 minutes: Zenkit limits the number of requests");
});

test("количество и перечень; задача, у которой без даты только подзадачи, приглушена", () => {
  const items = [item(2, "a", null), item(2, "a", "x"), item(2, "a", "x"), item(1, "b", "y"), item(1, "c", null)];
  const view = show({ status: "ready", items, folders: FOLDERS });
  expect(view.querySelector(".total")?.textContent).toBe("2 tasks and 3 subtasks");
  expect(outline(view)).toEqual([
    "[Дом]",
    "# Список 1",
    "(Задача b)",
    "- y",
    "Задача c",
    "# Список 2",
    "Задача a",
    "- x",
    "- x",
  ]);
  expect(taskLinks(view)).toEqual([
    ["Задача b", "https://todo.zenkit.com/i/l1/b"],
    ["Задача c", "https://todo.zenkit.com/i/l1/c"],
    ["Задача a", "https://todo.zenkit.com/i/l2/a"],
  ]);
});

test("элементов без даты нет", () => {
  const view = show({ status: "ready", items: [], folders: FOLDERS });
  expect(view.textContent).toContain("No items without a date");
  expect(view.querySelector(".total")).toBeNull();
});

test("загрузилось не всё: вместо количества — причина, списки и «Retry»", () => {
  const view = show({ status: "incomplete", failedLists: ["Дача", "Проект"] });
  const alert = view.querySelector("[role=alert]")!;
  expect(alert.textContent).toContain("Could not load the full Zenkit history");
  expect([...alert.querySelectorAll("li")].map((node) => node.textContent)).toEqual(["Дача", "Проект"]);
  expect(view.querySelector(".total")).toBeNull();
  clickButton(view, "Retry");
  expect(onRetry).toHaveBeenCalled();
});

test("ошибка всей загрузки", () => {
  const view = show({ status: "error", reason: "unavailable" });
  expect(view.querySelector("[role=alert] p")?.textContent).toBe(
    "Could not get data from Zenkit: the service is not responding",
  );
  expect(hasButton(view, "Retry")).toBe(true);
});
