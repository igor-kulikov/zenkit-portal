import { describe, expect, test } from "vitest";
import type { Move } from "../../src/priorities/model";
import { applyMove, buildQueue } from "../../src/priorities/queue";
import { ids, open } from "./builders";

describe("buildQueue", () => {
  test("по возрастанию значения, без задач без приоритета", () => {
    expect(ids(buildQueue([open("a", 10), open("b"), open("c", -5), open("d", 9), open("e", 0)]))).toBe("c e d a");
  });

  test("равные значения идут по shortId, как строки, при любом порядке загрузки", () => {
    const tasks = [open("b", 1), open("B", 1), open("a", 1), open("10", 1), open("9", 1)];
    expect(ids(buildQueue(tasks))).toBe("10 9 B a b");
    expect(ids(buildQueue(tasks.toReversed()))).toBe("10 9 B a b");
  });
});

describe("applyMove", () => {
  const tasks = [open("a", 1), open("b", 2), open("c", 3), open("new")];
  const after = (move: Move) => ids(applyMove(buildQueue(tasks), tasks, move));

  test.each([
    ["c", null, "c a b"],
    ["c", "a", "a c b"],
    ["a", "b", "b a c"],
    ["a", "c", "b c a"],
    ["a", null, "a b c"],
    ["new", "a", "a new b c"],
    ["new", null, "new a b c"],
  ])("%s после %s", (task, target, expected) => {
    expect(after({ kind: "place", task, after: target })).toBe(expected);
  });

  test("задачи after в очереди больше нет — в конец", () => {
    expect(after({ kind: "place", task: "a", after: "gone" })).toBe("b c a");
    expect(after({ kind: "place", task: "a", after: "new" })).toBe("b c a");
  });

  test("самой задачи нет среди открытых — очередь прежняя", () => {
    expect(after({ kind: "place", task: "gone", after: null })).toBe("a b c");
    expect(after({ kind: "remove", task: "gone" })).toBe("a b c");
  });

  test("убрать", () => {
    expect(after({ kind: "remove", task: "b" })).toBe("a c");
    expect(after({ kind: "remove", task: "new" })).toBe("a b c");
  });

  test("в пустую очередь", () => {
    expect(ids(applyMove([], tasks, { kind: "place", task: "new", after: null }))).toBe("new");
  });
});
