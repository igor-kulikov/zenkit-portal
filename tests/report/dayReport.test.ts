import { describe, expect, test } from "vitest";
import { dayBounds } from "../../src/report/dayBounds";
import { buildDayReport } from "../../src/report/dayReport";
import type { HistoryEvent, Task, TaskList } from "../../src/report/model";
import { closed, event, LIST, moved, task, taskClosed } from "./builders";

const LIST_B: TaskList = { id: 11, shortId: "list-b", name: "Бытовые дела", folderId: 1 };
const at = (text: string) => new Date(text).getTime();

function report(date: string, events: HistoryEvent[], tasks: Task[], lists: TaskList[] = [LIST, LIST_B]) {
  return buildDayReport({ date, bounds: dayBounds(date), lists, tasks, events, loadedAt: 777, failedLists: [] });
}

test("сценарий 1: задачи двух списков сгруппированы, у каждой название и время", () => {
  const events = [
    event(at("2026-12-24T10:00"), taskClosed, { task: "a" }),
    event(at("2026-12-24T09:00"), taskClosed, { task: "b", listId: 11 }),
  ];
  const tasks = [
    task({ shortId: "a", title: "Первая", closed: true }),
    task({ shortId: "b", title: "Вторая", closed: true, listId: 11 }),
  ];

  expect(report("2026-12-24", events, tasks)).toEqual({
    date: "2026-12-24",
    lists: [
      {
        listId: 11,
        shortId: "list-b",
        name: "Бытовые дела",
        tasks: [{ shortId: "b", title: "Вторая", closed: true, closedAt: at("2026-12-24T09:00"), subtasks: [] }],
      },
      {
        listId: 10,
        shortId: "list-a",
        name: "Список А",
        tasks: [{ shortId: "a", title: "Первая", closed: true, closedAt: at("2026-12-24T10:00"), subtasks: [] }],
      },
    ],
    closedTaskCount: 2,
    closedSubtaskCount: 0,
    loadedAt: 777,
    failedLists: [],
  });
});

test("сценарий 2: подзадача открытой задачи показана под ней, задача в количество не входит", () => {
  const time = at("2026-12-24T10:00");
  const result = report("2026-12-24", [event(time, closed("а"))], [task({}, "+ а", "- б")]);

  expect(result.lists[0]?.tasks).toEqual([
    { shortId: "task", title: "Задача", closed: false, closedAt: null, subtasks: [{ text: "а", closedAt: time }] },
  ]);
  expect([result.closedTaskCount, result.closedSubtaskCount]).toEqual([0, 1]);
});

test("сценарий 3: подзадача относится к своему дню, задача — к своему", () => {
  const events = [event(at("2026-12-23T18:00"), closed("а")), event(at("2026-12-24T10:00"), taskClosed)];
  const tasks = [task({ closed: true }, "+ а")];

  const day = report("2026-12-24", events, tasks);
  expect(day.lists[0]?.tasks[0]).toMatchObject({ closedAt: at("2026-12-24T10:00"), subtasks: [] });
  expect([day.closedTaskCount, day.closedSubtaskCount]).toEqual([1, 0]);

  const previous = report("2026-12-23", events, tasks);
  expect(previous.lists[0]?.tasks[0]).toMatchObject({ closed: true, closedAt: null, subtasks: [{ text: "а" }] });
  expect([previous.closedTaskCount, previous.closedSubtaskCount]).toEqual([0, 1]);
});

test("сценарий 4: день без закрытий — пустой отчёт", () => {
  const result = report("2026-12-24", [], [task({ closed: true }, "+ а")]);
  expect(result).toMatchObject({ lists: [], closedTaskCount: 0, closedSubtaskCount: 0 });
});

test("закрытие ровно в 00:00 относится к начавшемуся дню", () => {
  const events = [event(at("2026-12-24T00:00"), taskClosed)];
  const tasks = [task({ closed: true })];
  expect(report("2026-12-24", events, tasks).closedTaskCount).toBe(1);
  expect(report("2026-12-23", events, tasks).closedTaskCount).toBe(0);
});

test("из двух подзадач с одинаковым текстом в каждый день попадает одна", () => {
  const events = [event(at("2026-12-23T10:00"), closed("а")), event(at("2026-12-24T10:00"), closed("а"))];
  const tasks = [task({}, "+ а", "+ а")];
  expect(report("2026-12-23", events, tasks).closedSubtaskCount).toBe(1);
  expect(report("2026-12-24", events, tasks).closedSubtaskCount).toBe(1);
});

test("перенесённая задача показана в новом списке с прежним временем", () => {
  const time = at("2026-12-24T10:00");
  const events = [event(time, taskClosed), event(time + 1, moved("new"))];
  const result = report("2026-12-24", events, [task({ shortId: "new", listId: 11, closed: true })]);
  expect(result.lists).toMatchObject([{ listId: 11, tasks: [{ shortId: "new", closedAt: time }] }]);
});

describe("порядок", () => {
  test("задачи — по самому раннему закрытию внутри, подзадачи — по времени", () => {
    const hour = (h: number) => at("2026-12-24T00:00") + h * 3_600_000;
    const events = [
      event(hour(9), taskClosed, { task: "a" }),
      event(hour(12), taskClosed, { task: "b" }),
      event(hour(11), closed("поздняя"), { task: "b" }),
      event(hour(8), closed("ранняя"), { task: "b" }),
    ];
    const tasks = [
      task({ shortId: "a", closed: true }),
      task({ shortId: "b", closed: true }, "+ поздняя", "+ ранняя"),
    ];
    const entries = report("2026-12-24", events, tasks).lists[0]!.tasks;
    expect(entries.map((entry) => entry.shortId)).toEqual(["b", "a"]);
    expect(entries[0]!.subtasks.map((subtask) => subtask.text)).toEqual(["ранняя", "поздняя"]);
  });

  test("списки — по русскому алфавиту, при равных названиях — по id", () => {
    const names: [number, string][] = [[3, "Яблоки"], [2, "ёлка"], [5, "Ель"], [4, "ель"], [1, "Ель"]];
    const lists = names.map(([id, name]) => ({ id, name, shortId: `l${id}`, folderId: 1 }));
    const time = at("2026-12-24T10:00");
    const events = lists.map((list) => event(time, taskClosed, { task: `t${list.id}`, listId: list.id }));
    const tasks = lists.map((list) => task({ shortId: `t${list.id}`, listId: list.id, closed: true }));
    const ids = report("2026-12-24", events, tasks, lists).lists.map((list) => list.listId);
    expect(ids).toEqual([2, 4, 1, 5, 3]);
  });
});
