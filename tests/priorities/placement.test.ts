import { describe, expect, test } from "vitest";
import type { ClosedTask, OpenTask } from "../../src/priorities/model";
import { placementWrites } from "../../src/priorities/placement";
import { applyMove, buildQueue, compareByPriority } from "../../src/priorities/queue";
import { closed, ids, open } from "./builders";

const MAX = Number.MAX_SAFE_INTEGER;

/** Записи в виде `задача=значение`. */
const writes = (queue: OpenTask[], task: string, after: string | null, closedTasks: ClosedTask[] = []) =>
  placementWrites(queue, closedTasks, task, after).map(({ shortId, value }) => `${shortId}=${value}`);

describe("одна запись или ни одной", () => {
  test("шаг 1: значение уже между соседями", () => {
    const queue = [open("a", 1), open("b", 2), open("c", 3)];
    expect(writes(queue, "b", "a")).toEqual([]);
    expect(writes(queue, "a", null)).toEqual([]);
    expect(writes(queue, "c", "b")).toEqual([]);
    expect(writes([open("a", 7)], "a", null)).toEqual([]);
  });

  test("шаг 2: очередь пуста", () => {
    expect(writes([], "x", null)).toEqual(["x=1000"]);
    expect(writes([], "x", "gone")).toEqual(["x=1000"]);
  });

  test("шаг 3: в конец", () => {
    expect(writes([open("a", 1000), open("b", 2000)], "x", "b")).toEqual(["x=3000"]);
    expect(writes([open("a", 1000), open("b", 2000)], "a", "b")).toEqual(["a=3000"]);
    expect(writes([open("a", 10.2)], "x", "a")).toEqual(["x=1011"]);
    expect(writes([open("a", 1000), open("b", 2000)], "x", "gone")).toEqual(["x=3000"]);
  });

  test("шаг 4: в начало", () => {
    expect(writes([open("a", 1000), open("b", 2000)], "b", null)).toEqual(["b=0"]);
    expect(writes([open("a", -0.5)], "x", null)).toEqual(["x=-1001"]);
  });

  test("шаг 5: середина между соседями", () => {
    const between = (above: number, below: number) => writes([open("a", above), open("b", below)], "x", "a");
    expect(between(1000, 2000)).toEqual(["x=1500"]);
    expect(between(1000, 1002)).toEqual(["x=1001"]);
    expect(between(-3000, -1000)).toEqual(["x=-2000"]);
    expect(between(0.4, 1.2)).toEqual(["x=1"]);
    expect(between(-MAX, MAX)).toEqual(["x=0"]);
  });

  test("отрицательного нуля нет", () => {
    const [write] = placementWrites([open("a", -1000.5), open("b", 1000)], [], "x", "a");
    expect(Object.is(write?.value, -0)).toBe(false);
    expect(placementWrites([open("a", -0.5), open("b", 0.5)], [], "x", "a")).toEqual([{ shortId: "x", value: 0 }]);
  });
});

describe("шаг 6: соседи раздвигаются", () => {
  test("граница только сверху или только снизу: шаг от неё 1000", () => {
    expect(writes([open("a", 5), open("b", 5)], "x", "a")).toEqual(["b=2005", "x=1005"]);
    expect(writes([open("a", -MAX), open("b", 0)], "x", null)).toEqual(["a=-1000", "x=-2000"]);
    expect(writes([open("a", 0), open("b", MAX - 5000), open("c", MAX)], "x", "c")).toEqual([
      `c=${MAX - 4000}`,
      `x=${MAX - 3000}`,
    ]);
  });

  test("окно растёт, пока шаг меньше 10: сначала снизу, затем сверху", () => {
    const queue = (last: number) => [open("a", 0), open("b", 500), open("c", 501), open("d", last)];
    // Между 500 и 530 помещаются две задачи с шагом 10, между 500 и 529 — уже нет.
    expect(writes(queue(530), "x", "b")).toEqual(["c=520", "x=510"]);
    expect(writes(queue(529), "x", "b")).toEqual(["b=132", "c=396", "x=264"]);
  });

  test("очередь кончилась с обеих сторон: нумерация заново", () => {
    expect(writes([open("a", MAX)], "x", "a")).toEqual(["a=1000", "x=2000"]);
    expect(writes([open("a", -MAX)], "x", null)).toEqual(["a=2000", "x=1000"]);
  });

  test("сначала растущие значения снизу вверх, затем уменьшающиеся сверху вниз, последней — перемещаемая", () => {
    const equal = [open("a", 1), open("b", 1), open("c", 1), open("d", 1)];
    expect(writes(equal, "x", "b")).toEqual(["d=4001", "c=3001", "b=1001", "x=2001"]);
    const both = [open("a", 0), open("b", 50), open("c", 51), open("d", 75)];
    expect(writes(both, "x", "b")).toEqual(["c=54", "b=18", "x=36"]);
  });

  test("значения, заданные в Zenkit за пределами целых чисел, возвращаются в границы", () => {
    expect(writes([open("a", 1000), open("b", 1e300)], "x", "b")).toEqual(["b=2000", "x=3000"]);
    expect(writes([open("a", -1e300), open("b", 1000)], "x", null)).toEqual(["a=0", "x=-1000"]);
  });
});

describe("закрытые задачи", () => {
  test("между соседями: задача встаёт сразу после указанной, перед закрытой", () => {
    const queue = [open("a", 1000), open("c", 3000)];
    expect(writes(queue, "x", "a", [closed("b", 2000)])).toEqual(["x=1500"]);
    // Случай из quickstart.md, проверка 17: места нет, поэтому сдвигается и закрытая задача.
    expect(writes([open("a", 1), open("c", 3), open("x", 9000)], "x", "a", [closed("b", 2)])).toEqual([
      "a=-2997",
      "b=-997",
      "x=-1997",
    ]);
  });

  test("перед первой открытой: «Move to top» ставит и перед ними", () => {
    expect(writes([open("a", 1000)], "x", null, [closed("z", -5000)])).toEqual(["x=-6000"]);
  });

  test("после последней открытой: «Move to bottom» ставит и после них", () => {
    expect(writes([open("a", 1000)], "x", "a", [closed("z", 5000)])).toEqual(["x=6000"]);
    expect(writes([open("a", 1000), open("x", 2000)], "x", "a", [closed("z", 5000)])).toEqual(["x=6000"]);
  });

  test("в очереди только закрытые", () => {
    expect(writes([], "x", null, [closed("z", 5000)])).toEqual(["x=4000"]);
  });
});

describe("случайные перемещения", () => {
  /** Генератор mulberry32: одинаковые числа при каждом запуске. */
  function random(seed: number): () => number {
    let state = seed;
    return () => {
      state = (state + 0x6d2b79f5) | 0;
      let mixed = Math.imul(state ^ (state >>> 15), 1 | state);
      mixed = (mixed + Math.imul(mixed ^ (mixed >>> 7), 61 | mixed)) ^ mixed;
      return ((mixed ^ (mixed >>> 14)) >>> 0) / 2 ** 32;
    };
  }

  const start: Record<string, (next: () => number) => number> = {
    "обычные значения": (next) => Math.floor(next() * 50) * 1000,
    "одинаковые и соседние": (next) => Math.floor(next() * 4),
    дробные: (next) => (next() - 0.5) * 3,
    предельные: (next) => [MAX, MAX - 1, -MAX, -MAX + 1, 0, 1e300, -1e300][Math.floor(next() * 7)]!,
  };

  test.each(Object.entries(start))("%s: порядок верен после каждой записи", (_name, value) => {
    const next = random(20261229);
    const pick = <T>(items: readonly T[]): T => items[Math.floor(next() * items.length)]!;

    for (let round = 0; round < 25; round++) {
      let tasks = Array.from({ length: 12 }, (_, i) => open(`o${i}`, next() < 0.7 ? value(next) : null));
      let done = Array.from({ length: 5 }, (_, i) => closed(`c${i}`, value(next)));
      const everything = () => {
        const queued = buildQueue(tasks).map(({ shortId, priority }) => ({ shortId, priority: priority! }));
        return [...queued, ...done].sort(compareByPriority).map(({ shortId }) => shortId);
      };

      for (let count = 0; count < 60; count++) {
        const task = pick(tasks).shortId;
        const queue = buildQueue(tasks);
        const after = pick([null, ...queue.filter(({ shortId }) => shortId !== task).map(({ shortId }) => shortId)]);
        const expectedOpen = ids(applyMove(queue, tasks, { kind: "place", task, after }));
        const others = everything().filter((id) => id !== task);

        for (const write of placementWrites(queue, done, task, after)) {
          expect(Number.isSafeInteger(write.value)).toBe(true);
          const change = <T extends OpenTask | ClosedTask>(item: T): T =>
            item.shortId === write.shortId ? { ...item, priority: write.value } : item;
          tasks = tasks.map(change);
          done = done.map(change);
          expect(everything().filter((id) => id !== task)).toEqual(others);
        }

        expect(ids(buildQueue(tasks))).toBe(expectedOpen);
        const isLast = expectedOpen.endsWith(task);
        const place = after === null ? 0 : isLast ? others.length : others.indexOf(after) + 1;
        expect(everything().indexOf(task)).toBe(place);
      }
    }
  });
});
