import { expect, test } from "vitest";
import type { HistoryEvent, Task } from "../../src/report/model";
import { findUndated } from "../../src/report/undated";
import { closed, event, LIST, task, taskClosed } from "./builders";

const LIST_B = { id: 11, shortId: "list-b", name: "Бытовые дела", folderId: 1 };

function undated(events: HistoryEvent[], ...tasks: Task[]) {
  return findUndated({ lists: [LIST, LIST_B], tasks, events }).map((item) => [item.taskShortId, item.subtaskText]);
}

test("задача и подзадача, созданные закрытыми", () => {
  const items = findUndated({ lists: [LIST], tasks: [task({ closed: true }, "+ а", "- б")], events: [] });
  const common = {
    listId: 10,
    listShortId: "list-a",
    listName: "Список А",
    taskShortId: "task",
    taskTitle: "Задача",
  };
  expect(items).toEqual([
    { ...common, subtaskText: null },
    { ...common, subtaskText: "а" },
  ]);
});

test("элементы с известным временем и открытые в перечень не входят", () => {
  const events = [event(1, taskClosed), event(2, closed("а"))];
  expect(undated(events, task({ closed: true }, "+ а", "- б"), task({ shortId: "open" }))).toEqual([]);
});

test("закрытая подзадача копии остаётся без даты, хотя у оригинала дата есть", () => {
  const events = [event(1, closed("а"), { task: "original" })];
  const items = undated(events, task({ shortId: "original" }, "+ а"), task({ shortId: "copy" }, "+ а"));
  expect(items).toEqual([["copy", "а"]]);
});

test("из двух закрытых подзадач с одинаковым текстом без даты одна", () => {
  expect(undated([event(1, closed("а"))], task({}, "+ а", "+ а"))).toEqual([["task", "а"]]);
});

test("списки идут по алфавиту, задачи и подзадачи — как их вернул Zenkit", () => {
  const items = undated(
    [],
    task({ shortId: "z" }, "+ я", "+ а"),
    task({ shortId: "a", closed: true }),
    task({ shortId: "b", listId: 11, closed: true }),
  );
  expect(items).toEqual([
    ["b", null],
    ["z", "я"],
    ["z", "а"],
    ["a", null],
  ]);
});
