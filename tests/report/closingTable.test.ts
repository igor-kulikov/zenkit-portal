import { describe, expect, test } from "vitest";
import { reconcile, replay, subtaskClosings, taskClosing } from "../../src/report/closingTable";
import type { HistoryEvent, Task } from "../../src/report/model";
import {
  CHECKLIST,
  closed,
  event,
  moved,
  removed,
  renamed,
  reopened,
  task,
  taskClosed,
  taskReopened,
} from "./builders";

function closings(events: HistoryEvent[], ...tasks: Task[]) {
  const table = reconcile(replay(events), tasks);
  return {
    task: (shortId = "task") => taskClosing(table, shortId),
    subtask: (text: string, shortId = "task") => subtaskClosings(table, shortId, CHECKLIST, text),
  };
}

describe("задача", () => {
  test("закрытая задача получает время закрытия", () => {
    expect(closings([event(1, taskClosed)], task({ closed: true })).task()).toBe(1);
  });

  test("снова открытая задача времени не имеет", () => {
    expect(closings([event(1, taskClosed), event(2, taskReopened)], task()).task()).toBeNull();
  });

  test("после повторного закрытия остаётся последнее", () => {
    const events = [event(1, taskClosed), event(2, taskReopened), event(3, taskClosed)];
    expect(closings(events, task({ closed: true })).task()).toBe(3);
  });

  test("два закрытия подряд без открытия между ними дают последнее", () => {
    const events = [event(1, taskClosed), event(3, taskClosed)];
    expect(closings(events, task({ closed: true })).task()).toBe(3);
  });

  test("если задача сейчас открыта, закрытие из истории не учитывается", () => {
    expect(closings([event(1, taskClosed)], task()).task()).toBeNull();
  });

  test("открытие без закрытия в загруженном периоде ничего не меняет", () => {
    const events = [event(1, taskReopened), event(2, taskClosed)];
    expect(closings(events, task({ closed: true })).task()).toBe(2);
    expect(closings([event(1, taskReopened)], task()).task()).toBeNull();
  });

  test("удалённой задачи в таблице нет", () => {
    const result = closings([event(1, taskClosed), event(2, closed("а"))]);
    expect(result.task()).toBeNull();
    expect(result.subtask("а")).toEqual([]);
  });
});

describe("порядок событий", () => {
  test("события обрабатываются по времени, а не в порядке получения", () => {
    const events = [event(3, taskClosed), event(2, taskReopened), event(1, taskClosed)];
    expect(closings(events, task({ closed: true })).task()).toBe(3);
  });

  test("при равном времени порядок задаёт id", () => {
    const reopenedLast = [event(5, taskReopened, { id: 2 }), event(5, taskClosed, { id: 1 })];
    const closedLast = [event(5, taskClosed, { id: 2 }), event(5, taskReopened, { id: 1 })];
    expect(closings(reopenedLast, task({ closed: true })).task()).toBeNull();
    expect(closings(closedLast, task({ closed: true })).task()).toBe(5);
  });
});

describe("подзадача", () => {
  test("закрытие, открытие и повторное закрытие", () => {
    const events = [event(1, closed("а")), event(2, reopened("а")), event(3, closed("а"))];
    expect(closings(events, task({}, "+ а")).subtask("а")).toEqual([3]);
    expect(closings(events.slice(0, 2), task({}, "- а")).subtask("а")).toEqual([]);
  });

  test("переименование не меняет время", () => {
    const events = [event(1, closed("а")), event(2, renamed("а", "б")), event(3, renamed("б", "в"))];
    const result = closings(events, task({}, "+ в"));
    expect(result.subtask("в")).toEqual([1]);
    expect(result.subtask("а")).toEqual([]);
  });

  test("переименование открытой подзадачи не создаёт закрытия", () => {
    const events = [event(1, renamed("а", "б")), event(2, closed("б"))];
    expect(closings(events, task({}, "+ б")).subtask("б")).toEqual([2]);
  });

  test("переименование в уже закрытый текст сохраняет оба времени по порядку", () => {
    const events = [event(1, closed("а")), event(2, closed("б")), event(3, renamed("а", "б"))];
    expect(closings(events, task({}, "+ б", "+ б")).subtask("б")).toEqual([1, 2]);
  });

  test("удалённая подзадача исчезает", () => {
    const events = [event(1, closed("а")), event(2, removed("а"))];
    expect(closings(events, task({}, "- б")).subtask("а")).toEqual([]);
  });

  test("подзадача, созданная снова после удаления, старого времени не получает", () => {
    const events = [event(1, closed("а")), event(2, removed("а"))];
    expect(closings(events, task({}, "+ а")).subtask("а")).toEqual([]);
  });

  test("одинаковый текст в разных чек-листах не смешивается", () => {
    const events = [event(1, closed("а"))];
    const other = task({ checklists: [{ uuid: "другой", subtasks: [{ text: "а", closed: true }] }] });
    const table = reconcile(replay(events), [other]);
    expect(subtaskClosings(table, "task", "другой", "а")).toEqual([]);
  });
});

describe("перенос", () => {
  test("времена задачи и подзадач переходят к новой записи", () => {
    const events = [event(1, closed("а")), event(2, taskClosed), event(3, moved("new"))];
    const result = closings(events, task({ shortId: "new", closed: true }, "+ а"));
    expect(result.task("new")).toBe(2);
    expect(result.subtask("а", "new")).toEqual([1]);
    expect(result.task("task")).toBeNull();
  });

  test("два переноса подряд и действия после них", () => {
    const events = [
      event(1, closed("а")),
      event(2, taskClosed),
      event(3, moved("second")),
      event(4, moved("third"), { task: "second" }),
      event(5, closed("б"), { task: "third" }),
      event(6, reopened("а"), { task: "third" }),
    ];
    const result = closings(events, task({ shortId: "third", closed: true }, "- а", "+ б"));
    expect(result.task("third")).toBe(2);
    expect(result.subtask("а", "third")).toEqual([]);
    expect(result.subtask("б", "third")).toEqual([5]);
  });

  test("перенос без закрытий в загруженном периоде", () => {
    expect(closings([event(1, moved("new"))], task({ shortId: "new", closed: true })).task("new")).toBeNull();
  });
});

describe("подзадачи с одинаковым текстом", () => {
  test("обе закрыты — остаются оба времени", () => {
    const events = [event(1, closed("а")), event(2, closed("а"))];
    expect(closings(events, task({}, "+ а", "+ а")).subtask("а")).toEqual([1, 2]);
  });

  test("закрыта одна — остаётся самое позднее время", () => {
    const events = [event(1, closed("а")), event(2, closed("а"))];
    expect(closings(events, task({}, "+ а", "- а")).subtask("а")).toEqual([2]);
  });

  // Ограничения из data-model.md, раздел «Одинаковые тексты в одном чек-листе».
  test("снова открыта та, что закрыли раньше: остаётся её время", () => {
    const events = [event(1, closed("а")), event(2, closed("а")), event(3, reopened("а"))];
    expect(closings(events, task({}, "- а", "+ а")).subtask("а")).toEqual([1]);
  });

  test.each([
    ["удалена", removed("а"), task({}, "+ а")],
    ["переименована", renamed("а", "б"), task({}, "+ а", "- б")],
  ])("открытая %s: закрытая остаётся без времени", (_name, change, current) => {
    const result = closings([event(1, closed("а")), event(2, change)], current);
    expect(result.subtask("а")).toEqual([]);
    expect(result.subtask("б")).toEqual([]);
  });
});
