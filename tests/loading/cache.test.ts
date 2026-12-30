import { beforeEach, describe, expect, test, vi } from "vitest";
import { createCache } from "../../src/loading/cache";
import type { Cache } from "../../src/loading/cache";
import type { Api } from "../../src/zenkit/api";
import { ZenkitError } from "../../src/zenkit/errors";
import type { Priority } from "../../src/zenkit/scheduler";

const MINUTE = 60_000;
const DAY = 86_400_000;
/** Дата больше чем за 93 дня до `now`: её загрузка считается долгой. */
const OLD = -400 * DAY;

let now: number;
/** Если задано, загрузка перечня папок ждёт завершения этого обещания. */
let gate: Promise<void> | undefined;
let api: { [Name in keyof Api]: ReturnType<typeof vi.fn<Api[Name]>> };

beforeEach(() => {
  now = DAY * 10;
  gate = undefined;
  api = {
    folderOrder: vi.fn(async (): Promise<number[] | null> => null),
    todoFolders: vi.fn(async () => {
      await gate;
      return [
        { id: 1, name: "Дом", parentId: null, isFolder: true, sortOrder: null, lists: [] },
        { id: 2, name: "Работа", parentId: null, isFolder: true, sortOrder: null, lists: [] },
      ];
    }),
    tasks: vi.fn(async () => []),
    eventsSince: vi.fn(async () => []),
    allEvents: vi.fn(async () => []),
  };
});

/** Приоритет и сигнал каждой начатой загрузки. */
let started: { priority: Priority; signal: AbortSignal }[];
const newCache = () => {
  started = [];
  return createCache(
    (priority, signal) => {
      started.push({ priority, signal });
      return api;
    },
    () => now,
  );
};
/** Сколько раз начиналась загрузка. */
const loads = () => api.folderOrder.mock.calls.length;

describe("срок", () => {
  test("данные действуют 5 минут от начала загрузки, а не от её окончания", async () => {
    const cache = newCache();
    let open = () => {};
    gate = new Promise((resolve) => (open = resolve));
    const loading = cache.since(DAY);
    now += 3 * MINUTE;
    open();
    const first = await loading;
    expect(first.loadedAt).toBe(DAY * 10);

    now += 2 * MINUTE - 1;
    expect(await cache.since(DAY)).toBe(first);
    now += 1;
    expect(await cache.since(DAY)).not.toBe(first);
    expect(loads()).toBe(2);
  });

  test("если часы перевели назад, данные загружаются заново", async () => {
    const cache = newCache();
    await cache.since(DAY);
    now -= 1;
    await cache.since(DAY);
    expect(loads()).toBe(2);
  });
});

describe("полночь", () => {
  /** 11 января 1970 года, 23:57 в Берлине. */
  const BEFORE_MIDNIGHT = DAY * 10 + 23 * 60 * MINUTE - 3 * MINUTE;

  test("данные, загруженные до полуночи, после неё не подходят: последних закрытий в них нет", async () => {
    now = BEFORE_MIDNIGHT;
    const cache = newCache();
    const day = await cache.since(DAY * 9);
    const all = await cache.all();
    now += 3 * MINUTE - 1;
    expect([day, all]).toContain(await cache.since(DAY * 9));
    now += 1;
    expect((await cache.since(DAY * 9)).loadedAt).toBe(now);
  });

  test("загрузку, начатую до полуночи, после неё не ждут", async () => {
    now = BEFORE_MIDNIGHT;
    const cache = newCache();
    const before = cache.since(DAY * 9);
    now += 3 * MINUTE;
    const [, after] = await Promise.all([before, cache.since(DAY * 9)]);
    expect(after.loadedAt).toBe(now);
    expect(await cache.since(DAY * 9)).toBe(after);
  });
});

describe("период", () => {
  test("для более позднего дня хватает загруженного, для более раннего нужна новая загрузка", async () => {
    const cache = newCache();
    const first = await cache.since(DAY * 5);
    expect(await cache.since(DAY * 6)).toBe(first);
    const earlier = await cache.since(DAY * 4);
    expect(earlier.since).toBe(DAY * 4);
    expect(await cache.since(DAY * 5)).toBe(earlier);
    expect(loads()).toBe(2);
  });

  test("вся история подходит для любого дня, а данные дня для неё — нет", async () => {
    const cache = newCache();
    await cache.since(DAY * 5);
    const all = await cache.all();
    expect(all.since).toBeNull();
    expect(await cache.since(DAY)).toBe(all);
    expect(await cache.all()).toBe(all);
    expect(loads()).toBe(2);
  });

  test("вся история, загрузка которой началась раньше, не заменяет более свежие данные дня", async () => {
    const cache = newCache();
    let open = () => {};
    gate = new Promise((resolve) => (open = resolve));
    const all = cache.all();
    gate = undefined;
    now += MINUTE;
    const day = await cache.since(DAY * 5);
    open();
    const history = await all;

    expect(await cache.since(DAY * 5)).toBe(day);
    expect(await cache.since(DAY * 6)).toBe(day);
    expect(await cache.since(DAY * 4)).toBe(history);
    expect(loads()).toBe(2);
  });

  test("из двух одновременных загрузок остаётся та, что охватывает больший период", async () => {
    const cache = newCache();
    let open = () => {};
    gate = new Promise((resolve) => (open = resolve));
    const later = cache.since(DAY * 5);
    gate = undefined;
    const earlier = await cache.since(DAY * 4);
    open();
    await later;
    expect(await cache.since(DAY * 4)).toBe(earlier);
    expect(loads()).toBe(2);
  });
});

describe("что не сохраняется", () => {
  test("неполные данные", async () => {
    const cache = newCache();
    api.eventsSince.mockRejectedValueOnce(new ZenkitError("unavailable", "503"));
    expect((await cache.since(DAY)).failedLists).toEqual(["folder “Дом”"]);
    expect((await cache.since(DAY)).failedLists).toEqual([]);
    expect(loads()).toBe(2);
  });

  test("ошибки", async () => {
    const cache = newCache();
    api.folderOrder.mockRejectedValueOnce(new ZenkitError("unavailable", "503"));
    await expect(cache.all()).rejects.toMatchObject({ reason: "unavailable" });
    await expect(cache.all()).resolves.toMatchObject({ failedLists: [] });
  });
});

describe("одновременные запросы", () => {
  test("одинаковые вызывают одну загрузку", async () => {
    const cache = newCache();
    const [a, b] = await Promise.all([cache.since(DAY), cache.since(DAY)]);
    expect(a).toBe(b);
    await Promise.all([cache.all(), cache.all()]);
    expect(loads()).toBe(2);
  });
});

describe("загрузка с запасом", () => {
  test("данные загружаются с более раннего момента и подходят для дней между ними", async () => {
    const cache = newCache();
    const first = await cache.since(DAY * 5, DAY * 3);
    expect(first.since).toBe(DAY * 3);
    expect(await cache.since(DAY * 4, DAY * 2)).toBe(first);
    expect(await cache.since(DAY * 3, DAY)).toBe(first);
    expect(loads()).toBe(1);
    expect((await cache.since(DAY * 2, DAY)).since).toBe(DAY);
    expect(loads()).toBe(2);
  });

  test("день ждёт загрузку, которая уже идёт и его охватывает", async () => {
    const cache = newCache();
    const [a, b] = await Promise.all([cache.since(DAY * 5, DAY * 3), cache.since(DAY * 4, DAY * 2)]);
    expect(b).toBe(a);
    expect(loads()).toBe(1);
  });

  test("долгую загрузку за давнюю дату недавний день не ждёт, и она не заменяет более свежие данные", async () => {
    const cache = newCache();
    let open = () => {};
    gate = new Promise((resolve) => (open = resolve));
    const old = cache.since(OLD);
    gate = undefined;
    now += MINUTE;
    const recent = await cache.since(DAY * 9);
    expect(recent.since).toBe(DAY * 9);
    open();
    const oldData = await old;
    expect(await cache.since(DAY * 9)).toBe(recent);
    expect(await cache.since(DAY * 8)).toBe(oldData);
    expect(loads()).toBe(2);
  });

  test("более свежие данные сохраняются и тогда, когда долгая загрузка закончилась раньше", async () => {
    const cache = newCache();
    let openOld = () => {};
    let openRecent = () => {};
    gate = new Promise((resolve) => (openOld = resolve));
    const old = cache.since(OLD);
    gate = new Promise((resolve) => (openRecent = resolve));
    now += MINUTE;
    const loading = cache.since(DAY * 9);
    openOld();
    await old;
    openRecent();
    const recent = await loading;
    expect(await cache.since(DAY * 9)).toBe(recent);
    expect(loads()).toBe(2);
  });

  test("давняя дата ждёт идущую долгую загрузку, в том числе всей истории", async () => {
    const cache = newCache();
    const [a, b] = await Promise.all([cache.since(OLD), cache.since(OLD + 100 * DAY)]);
    expect(b).toBe(a);
    cache.clear();
    const [all, day] = await Promise.all([cache.all(), cache.since(OLD)]);
    expect(day).toBe(all);
    expect(loads()).toBe(2);
  });

  test("чем больше период, тем ниже приоритет загрузки", async () => {
    const cache = newCache();
    for (const days of [1, 31, 32, 93, 94]) {
      await cache.since(now - days * DAY);
    }
    await cache.all();
    expect(started.map(({ priority }) => priority)).toEqual([
      "screen",
      "screen",
      "months",
      "months",
      "history",
      "history",
    ]);
  });

  test("недавний день не ждёт загрузку за несколько месяцев, а давний ждёт", async () => {
    const cache = newCache();
    const [months, today, older] = await Promise.all([
      cache.since(now - 80 * DAY, now - 87 * DAY),
      cache.since(now - DAY),
      cache.since(now - 60 * DAY, now - 67 * DAY),
    ]);
    expect(today.since).toBe(now - DAY);
    expect(older).toBe(months);
    expect(loads()).toBe(2);
  });

  test("дата в пределах трёх месяцев не ждёт загрузку всей истории", async () => {
    const cache = newCache();
    const [all, day] = await Promise.all([cache.all(), cache.since(now - 26 * DAY, now - 33 * DAY)]);
    expect(day).not.toBe(all);
    expect(day.since).toBe(now - 33 * DAY);
  });

  test("долгую загрузку, которая идёт больше 5 минут, продолжают ждать", async () => {
    const cache = newCache();
    let open = () => {};
    gate = new Promise((resolve) => (open = resolve));
    const first = cache.all();
    now += 6 * MINUTE;
    const again = cache.all();
    const day = cache.since(OLD);
    open();
    expect(await again).toBe(await first);
    expect(await day).toBe(await first);
    expect(loads()).toBe(1);
  });

  test("загрузку, которая остановилась вместе с уснувшим устройством, прерывают и начинают заново", async () => {
    for (const read of [
      (cache: Cache) => cache.all(),
      (cache: Cache) => cache.since(OLD),
      (cache: Cache) => cache.since(now - DAY),
    ]) {
      const cache = newCache();
      let open = () => {};
      gate = new Promise((resolve) => (open = resolve));
      const stuck = read(cache);
      gate = undefined;
      now += 10 * MINUTE;
      const fresh = await read(cache);
      expect(fresh.loadedAt).toBe(now);
      expect(started.map(({ signal }) => signal.aborted)).toEqual([true, false]);
      open();
      await stuck;
      expect(await read(cache)).toBe(fresh);
    }
  });

  test("загрузку всей истории день не ждёт: она длится больше минуты", async () => {
    const cache = newCache();
    await Promise.all([cache.all(), cache.since(DAY * 5)]);
    expect(loads()).toBe(2);
  });
});

describe("clear", () => {
  test("забывает загруженное", async () => {
    const cache = newCache();
    await cache.since(DAY);
    await cache.all();
    cache.clear();
    await cache.since(DAY);
    expect(loads()).toBe(3);
  });

  test("загрузка, начатая раньше, в кэш не попадает и к новым запросам не относится", async () => {
    const cache = newCache();
    let open = () => {};
    gate = new Promise((resolve) => (open = resolve));
    const before = cache.since(DAY);
    cache.clear();
    const after = cache.since(DAY);
    open();

    const [old, fresh] = await Promise.all([before, after]);
    expect(old).not.toBe(fresh);
    expect(await cache.since(DAY)).toBe(fresh);
    expect(loads()).toBe(2);
  });
});
