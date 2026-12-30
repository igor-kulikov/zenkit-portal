import { afterEach, beforeEach, describe, expect, test, vi } from "vitest";
import type { MockInstance } from "vitest";
import { startApp } from "../../src/ui/app";
import { createFakeZenkit, FAKE_NOW, json, LISTS, priorityUuid, WRONG_KEY } from "../fake/fakeZenkit";
import type { FakeZenkit, Override } from "../fake/fakeZenkit";
import { byText, clickButton, clickLink, dragTask, hasButton, hasLink, isDisabled, outline, submitKey } from "./screen";

const KEY = "good-secret-key";
const STORAGE_NAME = "zenkit-portal.api-key";
const DAY_MS = 86_400_000;

let root: HTMLElement;
let now: number;
/** Ответ вместо обычного; меняется по ходу теста. */
let override: Override;
let requests: string[];
let zenkit: FakeZenkit;
let listeners: MockInstance<(type: string, listener: EventListenerOrEventListenerObject) => void>[];

beforeEach(() => {
  localStorage.clear();
  root = document.createElement("main");
  document.body.replaceChildren(root);
  now = FAKE_NOW;
  override = () => undefined;
  requests = [];
  zenkit = createFakeZenkit((path, method) => {
    requests.push(path);
    return override(path, method);
  });
  listeners = [vi.spyOn(window, "addEventListener"), vi.spyOn(document, "addEventListener")];
});

// Приложение живёт, пока открыта страница, поэтому само обработчики не снимает.
afterEach(() => {
  for (const [target, spy] of [[window, listeners[0]], [document, listeners[1]]] as const) {
    for (const [type, listener] of spy!.mock.calls) {
      target.removeEventListener(type, listener as EventListener);
    }
    spy!.mockRestore();
  }
});

function start(url = "/", key: string | null = KEY) {
  if (key !== null) {
    localStorage.setItem(STORAGE_NAME, key);
  }
  history.replaceState(null, "", url);
  startApp({ root, clock: () => now, fetch: zenkit.fetch });
}

const address = () => location.pathname + location.search;
const heading = () => root.querySelector("h1")?.textContent;
const shows = (text: string) => vi.waitFor(() => expect(root.textContent).toContain(text));
const showsReport = (day: string) =>
  vi.waitFor(() => {
    expect(heading()).toBe(day);
    expect(root.textContent).toContain("Data as of");
  });
const loads = () => requests.filter((path) => path === "/users/me").length;

function returnToScreen() {
  document.dispatchEvent(new Event("visibilitychange"));
}

function pickDate(date: string) {
  const input = root.querySelector("input")!;
  input.value = date;
  input.dispatchEvent(new Event("change"));
}

describe("отчёт", () => {
  test("при открытии — за сегодня", async () => {
    start();
    expect(root.textContent).toContain("Loading data from Zenkit…");
    await showsReport("Friday, 25 December 2026");
    expect(outline(root)).toEqual([
      "[Дом]",
      "# Покупки",
      "✓ Подарок на день рождения 13:05",
      "(Продукты на неделю open)",
      "- ✓ Молоко безлактозное 19:00",
      "- ✓ Хлеб 19:20",
      "# Ремонт",
      expect.stringMatching(/^✓ Покрасить стены .* 16:30$/),
    ]);
  });

  test("дата из адреса", async () => {
    start("/?date=2026-12-24");
    await showsReport("Thursday, 24 December 2026");
    expect(outline(root)).toEqual([
      "[Дом]",
      "# Покупки",
      "(Продукты на неделю open)",
      "- ✓ Кофе 11:00",
      "# Ремонт",
      "✓ <img src=x onerror=alert(1)> Повесить полку 09:00",
      expect.stringMatching(/^\(Покрасить стены .* completed\)$/),
      "- ✓ Купить краску 10:00",
    ]);
  });

  test("неверная дата в адресе: запросов нет, «Today» открывает отчёт", async () => {
    start("/?date=2099-01-01");
    await shows("A future date cannot be selected");
    expect(requests).toEqual([]);
    clickButton(root, "Today");
    await showsReport("Friday, 25 December 2026");
    expect(address()).toBe("/");
  });

  test("«Refresh» загружает данные заново, переход между днями — нет", async () => {
    start("/?date=2026-12-24");
    await showsReport("Thursday, 24 December 2026");
    pickDate("2026-12-25");
    await showsReport("Friday, 25 December 2026");
    expect(loads()).toBe(1);

    now += 60_000;
    clickButton(root, "Refresh");
    await shows("Data as of 20:01");
    expect(loads()).toBe(2);
  });

  test("часть списков не загрузилась", async () => {
    override = (path) => (path === "/lists/11/elements" ? json({}, 404) : undefined);
    start();
    await shows("The report is incomplete. These lists were not loaded:");
    expect(root.querySelector("[role=alert] li")?.textContent).toBe("Ремонт");
    expect(outline(root)).toContain("# Покупки");
  });

  test("после ошибки «Retry» показывает отчёт", async () => {
    override = () => json({}, 404);
    start();
    await shows("Could not get data from Zenkit: the request was rejected");
    override = () => undefined;
    clickButton(root, "Retry");
    await showsReport("Friday, 25 December 2026");
  });

  test("нет интернета", async () => {
    const onLine = vi.spyOn(navigator, "onLine", "get").mockReturnValue(false);
    override = () => Promise.reject(new TypeError("Failed to fetch"));
    start();
    await shows("No internet connection");
    onLine.mockRestore();
  });

  test("результат прежней загрузки не заменяет экран выбранного позже дня", async () => {
    const slow: ((response: Response | undefined) => void)[] = [];
    // Первая загрузка ждёт, пока её не отпустят, следующие идут сразу.
    override = (path) =>
      path === "/users/me" && slow.length === 0
        ? new Promise((resolve) => slow.push(() => resolve(json({}))))
        : undefined;
    start();
    pickDate("2026-12-24");
    await showsReport("Thursday, 24 December 2026");

    slow[0]!(undefined);
    await new Promise((resolve) => setTimeout(resolve, 20));
    expect(heading()).toBe("Thursday, 24 December 2026");
    expect(outline(root)).toContain("- ✓ Кофе 11:00");
  });

  test("ошибка прежней загрузки тоже не показывается", async () => {
    let fail = () => {};
    override = (path) =>
      path === "/users/me" && loads() === 1
        ? new Promise((resolve) => (fail = () => resolve(json({}, 401))))
        : undefined;
    start();
    pickDate("2026-12-24");
    await showsReport("Thursday, 24 December 2026");
    fail();
    await new Promise((resolve) => setTimeout(resolve, 20));
    expect(heading()).toBe("Thursday, 24 December 2026");
  });
});

describe("соседние дни", () => {
  test("на два дня назад и обратно к сегодняшнему", async () => {
    start();
    await showsReport("Friday, 25 December 2026");
    clickButton(root, "Previous day");
    await showsReport("Thursday, 24 December 2026");
    expect(address()).toBe("/?date=2026-12-24");
    clickButton(root, "Previous day");
    await showsReport("Wednesday, 23 December 2026");
    clickButton(root, "Next day");
    await showsReport("Thursday, 24 December 2026");
    expect(outline(root)).toContain("- ✓ Кофе 11:00");
    clickButton(root, "Next day");
    await showsReport("Friday, 25 December 2026");
    expect(address()).toBe("/");
    expect(isDisabled(root, "Next day")).toBe(true);
  });

  test("неделю назад портал листает за две загрузки", async () => {
    start();
    await showsReport("Friday, 25 December 2026");
    for (let days = 1; days <= 8; days++) {
      clickButton(root, "Previous day");
    }
    await showsReport("Thursday, 17 December 2026");
    expect(loads()).toBe(2);
    clickButton(root, "Previous day");
    await showsReport("Wednesday, 16 December 2026");
    expect(loads()).toBe(3);
  });
});

describe("переходы", () => {
  test("«Назад» и «Вперёд» переключают экраны и дни", async () => {
    start();
    await showsReport("Friday, 25 December 2026");
    pickDate("2026-12-24");
    await showsReport("Thursday, 24 December 2026");
    expect(address()).toBe("/?date=2026-12-24");
    clickLink(root, "Zenkit key");
    expect(address()).toBe("/?view=settings");
    expect(heading()).toBe("Zenkit key");

    history.back();
    await showsReport("Thursday, 24 December 2026");
    history.back();
    await showsReport("Friday, 25 December 2026");
    history.forward();
    await showsReport("Thursday, 24 December 2026");
  });

  test("сегодняшняя дата, выбранная в поле, открывает адрес без даты", async () => {
    start("/?date=2026-12-24");
    pickDate("2026-12-25");
    expect(address()).toBe("/");
    await showsReport("Friday, 25 December 2026");
  });

  test("повторное «Today» не добавляет записей в историю", async () => {
    start();
    const length = history.length;
    clickButton(root, "Today");
    expect(history.length).toBe(length);
    await showsReport("Friday, 25 December 2026");
  });
});

describe("элементы без даты", () => {
  test("перечень и возврат к отчёту", async () => {
    start();
    await showsReport("Friday, 25 December 2026");
    clickLink(root, "Items without a closing date");
    expect(address()).toBe("/?view=undated");
    await shows("1 task and 2 subtasks");
    expect(outline(root)).toEqual(["[Дом]", "# Покупки", "Список из старого приложения", "- Лампочки", "- Батарейки"]);
    clickLink(root, "Back to report");
    await showsReport("Friday, 25 December 2026");
  });

  test("при неполной загрузке количества нет, «Retry» загружает заново", async () => {
    override = (path) => (path.startsWith("/workspaces/3/") ? json({}, 404) : undefined);
    start("/?view=undated");
    await shows("Could not load the full Zenkit history");
    expect(root.querySelector("[role=alert] li")?.textContent).toBe("folder “Пустая папка”");
    expect(root.textContent).not.toContain("1 task");
    override = () => undefined;
    clickButton(root, "Retry");
    await shows("1 task and 2 subtasks");
  });
});

describe("ключ", () => {
  test("без ключа по любому адресу открыт экран ключа, после сохранения — запрошенный экран", async () => {
    start("/?date=2026-12-24", null);
    expect(heading()).toBe("Zenkit key");
    expect(requests).toEqual([]);

    submitKey(root, `  ${KEY}\n`);
    await showsReport("Thursday, 24 December 2026");
    expect(localStorage.getItem(STORAGE_NAME)).toBe(KEY);
    expect(address()).toBe("/?date=2026-12-24");
  });

  test("после сохранения на самом экране ключа открыт отчёт за сегодня", async () => {
    start("/?view=settings", null);
    submitKey(root, KEY);
    await showsReport("Friday, 25 December 2026");
    expect(address()).toBe("/");
  });

  test("пустое поле", async () => {
    start("/", null);
    submitKey(root, "  ");
    await shows("Enter a key");
    expect(requests).toEqual([]);
  });

  test("неверный ключ не заменяет сохранённый", async () => {
    start("/?view=settings");
    submitKey(root, WRONG_KEY);
    await shows("Zenkit did not accept the key");
    expect(localStorage.getItem(STORAGE_NAME)).toBe(KEY);
    clickLink(root, "Back to report");
    await showsReport("Friday, 25 December 2026");
  });

  test("при другой ошибке ключ не сохраняется", async () => {
    override = () => json({}, 404);
    start("/", null);
    submitKey(root, KEY);
    await shows("Could not get data from Zenkit: the request was rejected");
    expect(localStorage.getItem(STORAGE_NAME)).toBeNull();
  });

  test("отозванный ключ: экран ключа с причиной, после нового ключа — запрошенный экран", async () => {
    start("/?view=undated", WRONG_KEY);
    await shows("Zenkit did not accept the key");
    expect(heading()).toBe("Zenkit key");
    expect(root.textContent).toContain("Key saved");
    submitKey(root, KEY);
    await shows("1 task and 2 subtasks");
  });

  test("удаление убирает ключ и загруженные данные", async () => {
    start();
    await showsReport("Friday, 25 December 2026");
    clickLink(root, "Zenkit key");
    clickButton(root, "Delete key from this device");

    expect(localStorage.getItem(STORAGE_NAME)).toBeNull();
    expect(heading()).toBe("Zenkit key");
    expect(root.textContent).not.toContain("Key saved");
    expect(hasLink(root, "Back to report")).toBe(false);
    expect(hasButton(root, "Delete key from this device")).toBe(false);

    const before = loads();
    submitKey(root, KEY);
    await showsReport("Friday, 25 December 2026");
    // Проверка ключа и новая загрузка: прежние данные не использованы.
    expect(loads()).toBe(before + 2);
  });

  test("ключ, удалённый во время проверки нового, не возвращается", async () => {
    let answer = () => {};
    start("/?view=settings");
    override = (path) =>
      path === "/users/me" ? new Promise((resolve) => (answer = () => resolve(json({})))) : undefined;
    submitKey(root, "another-key");
    await vi.waitFor(() => expect(requests).toEqual(["/users/me"]));
    clickButton(root, "Delete key from this device");
    answer();
    await new Promise((resolve) => setTimeout(resolve, 20));
    expect(localStorage.getItem(STORAGE_NAME)).toBeNull();
    expect(heading()).toBe("Zenkit key");
  });

  describe("другая вкладка", () => {
    const changeElsewhere = (key: string | null) => {
      if (key === null) {
        localStorage.removeItem(STORAGE_NAME);
      } else {
        localStorage.setItem(STORAGE_NAME, key);
      }
      window.dispatchEvent(new StorageEvent("storage", { key: STORAGE_NAME }));
    };

    test("удалила ключ: данные исчезают, открыт экран ключа", async () => {
      start();
      await showsReport("Friday, 25 December 2026");
      changeElsewhere(null);
      expect(heading()).toBe("Zenkit key");
      expect(root.textContent).not.toContain("Key saved");
      expect(root.textContent).not.toContain("Подарок");
    });

    test("сохранила ключ: открыт запрошенный экран", async () => {
      start("/?date=2026-12-24", null);
      changeElsewhere(KEY);
      await showsReport("Thursday, 24 December 2026");
    });

    test("записала то же самое или другую запись: ничего не меняется", async () => {
      start();
      await showsReport("Friday, 25 December 2026");
      changeElsewhere(KEY);
      window.dispatchEvent(new StorageEvent("storage", { key: "zenkit-portal.request-times" }));
      expect(root.textContent).toContain("Подарок");
      expect(loads()).toBe(1);
    });
  });

  test("сохранённого ключа нет в HTML ни одного экрана", async () => {
    start();
    await showsReport("Friday, 25 December 2026");
    expect(document.documentElement.outerHTML).not.toContain(KEY);
    clickLink(root, "Zenkit key");
    expect(document.documentElement.outerHTML).not.toContain(KEY);
    expect(root.querySelector("input")!.value).toBe("");
    clickLink(root, "Back to report");
    clickLink(root, "Items without a closing date");
    await shows("1 task and 2 subtasks");
    expect(document.documentElement.outerHTML).not.toContain(KEY);
  });
});

const pause = () => new Promise((resolve) => setTimeout(resolve, 20));

/** Названия вкладок; открытая — в квадратных скобках. */
const tabs = () =>
  [...root.querySelectorAll('nav[aria-label="Portal sections"] a')].map((link) =>
    link.getAttribute("aria-current") === "page" ? `[${link.textContent}]` : link.textContent,
  );
const queue = () => [...root.querySelectorAll(".queue-row .title")].map((link) => link.textContent);
const showsQueue = (...titles: string[]) => vi.waitFor(() => expect(queue()).toEqual(titles));
const drag = (title: string, place: number) => dragTask(root, title, place);
const press = (label: string) => root.querySelector<HTMLButtonElement>(`button[aria-label="${label}"]`)!.click();
const START = ["Выбрать плитку", "Продукты на неделю", "Подписать договор аренды", "Лампочки для кухни"];
const isWrite = (method: string) => method === "PUT";

describe("вкладки", () => {
  test("портал открывается на закрытых задачах, вкладка в адресе", async () => {
    start();
    expect(tabs()).toEqual(["[Completed tasks]", "Cross-List Priorities"]);
    await showsReport("Friday, 25 December 2026");
    clickLink(root, "Cross-List Priorities");
    expect(address()).toBe("/?view=priorities");
    expect(tabs()).toEqual(["Completed tasks", "[Cross-List Priorities]"]);
    expect(heading()).toBe("Task priorities");
    await showsQueue(...START);
  });

  test("обновление страницы оставляет вкладку приоритетов, возврат открывает отчёт за сегодня", async () => {
    start("/?view=priorities");
    expect(tabs()).toEqual(["Completed tasks", "[Cross-List Priorities]"]);
    await showsQueue(...START);
    clickLink(root, "Completed tasks");
    expect(address()).toBe("/");
    await showsReport("Friday, 25 December 2026");
  });

  test("возврат к выбранному дню", async () => {
    start();
    pickDate("2026-12-24");
    clickLink(root, "Cross-List Priorities");
    clickLink(root, "Completed tasks");
    await showsReport("Thursday, 24 December 2026");
    expect(address()).toBe("/?date=2026-12-24");
  });

  test.each([
    ["/", "Saturday, 26 December 2026", "/"],
    ["/?date=2026-12-25", "Friday, 25 December 2026", "/?date=2026-12-25"],
  ])("возврат к %s после полуночи — %s", async (url, day, expected) => {
    start(url);
    await showsReport("Friday, 25 December 2026");
    clickLink(root, "Cross-List Priorities");
    await showsQueue(...START);
    now += DAY_MS;
    clickLink(root, "Completed tasks");
    await showsReport(day);
    expect(address()).toBe(expected);
  });

  test("экран элементов без даты — на вкладке отчёта, она ведёт к отчёту", async () => {
    start("/?date=2026-12-24");
    clickLink(root, "Items without a closing date");
    expect(tabs()).toEqual(["[Completed tasks]", "Cross-List Priorities"]);
    clickLink(root, "Cross-List Priorities");
    clickLink(root, "Completed tasks");
    await showsReport("Thursday, 24 December 2026");
  });

  test("«Назад» и «Вперёд» переключают вкладки", async () => {
    start("/?date=2026-12-24");
    clickLink(root, "Cross-List Priorities");
    await showsQueue(...START);
    history.back();
    await showsReport("Thursday, 24 December 2026");
    history.forward();
    await showsQueue(...START);
    expect(tabs()).toEqual(["Completed tasks", "[Cross-List Priorities]"]);
  });

  test("без ключа и на экране ключа вкладок нет", async () => {
    start("/?view=priorities", null);
    expect(heading()).toBe("Zenkit key");
    expect(tabs()).toEqual([]);
    submitKey(root, KEY);
    await showsQueue(...START);
    expect(tabs()).toHaveLength(2);
    clickLink(root, "Zenkit key");
    expect(tabs()).toEqual([]);
    clickLink(root, "Back to report");
    await showsReport("Friday, 25 December 2026");
    expect(hasLink(root, "Zenkit key")).toBe(true);
  });

  test("вкладки видны при загрузке и при ошибке", async () => {
    override = () => json({}, 404);
    start("/?view=priorities");
    expect(root.textContent).toContain("Loading data from Zenkit…");
    expect(tabs()).toHaveLength(2);
    await shows("Could not get data from Zenkit: the request was rejected");
    expect(tabs()).toHaveLength(2);
    expect(hasLink(root, "Zenkit key")).toBe(true);
    override = () => undefined;
    clickButton(root, "Retry");
    await showsQueue(...START);
  });
});

describe("приоритеты", () => {
  const openScreen = async () => {
    start("/?view=priorities");
    await showsQueue(...START);
  };

  test("перемещение видно сразу и сохраняется", async () => {
    await openScreen();
    drag("Лампочки для кухни", 1);
    const moved = [START[3]!, ...START.slice(0, 3)];
    expect(queue()).toEqual(moved);
    expect(root.textContent).toContain("Saving…");
    await shows("Order saved");
    // Другое устройство видит тот же порядок.
    const other = document.createElement("main");
    startApp({ root: other, clock: () => now, fetch: zenkit.fetch });
    await vi.waitFor(() =>
      expect([...other.querySelectorAll(".queue-row .title")].map((link) => link.textContent)).toEqual(moved),
    );
  });

  test("у задачи видны только невыполненные подзадачи, и после перемещения они остаются раскрытыми", async () => {
    await openScreen();
    const subtasks = () => [...root.querySelectorAll(".task-subtasks li")].map((item) => item.textContent);
    press("Subtasks (1): Продукты на неделю");
    expect(subtasks()).toEqual(["Сыр"]);
    drag("Продукты на неделю", 1);
    await shows("Order saved");
    expect(subtasks()).toEqual(["Сыр"]);
    // Портал подзадачи только показывает.
    expect(requests.filter((path) => path.startsWith("/lists/10/entries/"))).toEqual(["/lists/10/entries/t-food"]);
  });

  test("сохранение продолжается на другой вкладке", async () => {
    await openScreen();
    let release = () => {};
    override = (_path, method) =>
      isWrite(method) ? new Promise((_resolve, reject) => (release = () => reject(new Error()))) : undefined;
    drag("Лампочки для кухни", 1);
    press("Remove: Продукты на неделю");
    clickLink(root, "Completed tasks");
    await showsReport("Friday, 25 December 2026");
    override = () => undefined;
    release();
    const food = zenkit.entries.find(({ shortId }) => shortId === "t-food")!;
    await vi.waitFor(() => expect(food["00000000-0000-4000-8000-000000000010_number"]).toBeNull(), 3000);
    expect(heading()).toBe("Friday, 25 December 2026");
    clickLink(root, "Cross-List Priorities");
    expect(root.textContent).toContain("Order saved");
    expect(queue()).toEqual([START[3], START[0], START[2]]);
  });

  test("браузер спрашивает подтверждение, только пока идёт сохранение", async () => {
    const leaving = () => {
      const event = new Event("beforeunload", { cancelable: true });
      window.dispatchEvent(event);
      return event.defaultPrevented;
    };
    await openScreen();
    expect(leaving()).toBe(false);
    drag("Лампочки для кухни", 1);
    expect(leaving()).toBe(true);
    clickLink(root, "Completed tasks");
    expect(leaving()).toBe(true);
    clickLink(root, "Cross-List Priorities");
    await shows("Order saved");
    expect(leaving()).toBe(false);
  });

  test("сбой: сообщение, которое можно закрыть", async () => {
    await openScreen();
    override = (_path, method) => (isWrite(method) ? json({}, 403) : undefined);
    drag("Лампочки для кухни", 1);
    await shows("Zenkit does not allow changes to the list “Покупки”");
    expect(queue()).toEqual(START);
    clickButton(root, "Close");
    expect(root.querySelector("[role=alert]")).toBeNull();
  });

  test("непринятый ключ открывает экран ключа, после нового — снова приоритеты", async () => {
    start("/?view=priorities", WRONG_KEY);
    await shows("Zenkit did not accept the key");
    expect(heading()).toBe("Zenkit key");
    submitKey(root, KEY);
    await showsQueue(...START);
  });

  test("ключ отозвали во время работы: экран ключа вместо сообщения о сбое", async () => {
    await openScreen();
    override = () => json({}, 401);
    drag("Лампочки для кухни", 1);
    await shows("Zenkit did not accept the key");
    expect(heading()).toBe("Zenkit key");
    expect(root.textContent).not.toContain("Order not saved");
  });

  test("ключ отозвали, пока открыта другая вкладка: она остаётся, экран ключа — при возврате", async () => {
    await openScreen();
    clickLink(root, "Completed tasks");
    await showsReport("Friday, 25 December 2026");
    clickLink(root, "Cross-List Priorities");
    override = () => json({}, 401);
    drag("Лампочки для кухни", 1);
    clickLink(root, "Completed tasks");
    await pause();
    expect(heading()).toBe("Friday, 25 December 2026");
    clickLink(root, "Cross-List Priorities");
    await shows("Zenkit did not accept the key");
  });

  test("после удаления и смены ключа во время сохранения прежние задачи не появляются", async () => {
    await openScreen();
    const releases: (() => void)[] = [];
    override = (_path, method) =>
      isWrite(method) ? new Promise((resolve) => releases.push(() => resolve(json({}, 404)))) : undefined;
    drag("Лампочки для кухни", 1);
    press("Remove: Продукты на неделю");
    await vi.waitFor(() => expect(releases).toHaveLength(1));
    clickLink(root, "Zenkit key");
    clickButton(root, "Delete key from this device");
    releases[0]!();
    await pause();
    expect(heading()).toBe("Zenkit key");
    expect(root.textContent).not.toContain("Лампочки");
    expect(releases).toHaveLength(1);

    zenkit.entries.length = 0;
    override = () => undefined;
    submitKey(root, "another-key");
    await showsReport("Friday, 25 December 2026");
    clickLink(root, "Cross-List Priorities");
    expect(root.textContent).not.toContain("Лампочки");
    await shows("No open tasks");
  });

  describe("перетаскивание", () => {
    /** Строки очереди по 40 точек, а сама очередь — 200 × 400. */
    function layOut() {
      root.querySelector(".queue-column")!.getBoundingClientRect = () => new DOMRect(0, 0, 200, 400);
      root.querySelectorAll(".queue-row").forEach((row, index) => {
        row.getBoundingClientRect = () => new DOMRect(0, index * 40, 200, 40);
      });
    }
    const pointer = (type: string, target: EventTarget, y: number) =>
      target.dispatchEvent(new PointerEvent(type, { bubbles: true, pointerId: 1, isPrimary: true, clientX: 10, clientY: y }));
    const handleOf = (title: string) =>
      byText(root, ".title", title)!.closest("li")!.querySelector<HTMLElement>(".handle")!;

    test("задача из списка без поля сразу стоит там, где её отпустили", async () => {
      await openScreen();
      byText(root, ".branch-name", "Проект")!.closest("summary")!.click();
      layOut();
      pointer("pointerdown", handleOf("Отрепетировать доклад"), 300);
      pointer("pointermove", document, 50);
      pointer("pointerup", document, 50);
      const expected = [START[0]!, "Отрепетировать доклад", ...START.slice(1)];
      expect(queue()).toEqual(expected);
      expect(requests).not.toContain("/lists/20/entries/t-slides");
      await shows("Order saved");
      expect(queue()).toEqual(expected);
      expect(requests).toContain("/lists/20/entries/t-slides");
    });

    test("результат сохранения, пришедший во время жеста, показан после него", async () => {
      await openScreen();
      drag("Лампочки для кухни", 1);
      layOut();
      pointer("pointerdown", handleOf(START[0]!), 60);
      pointer("pointermove", document, 100);
      await pause();
      expect(root.textContent).toContain("Saving…");
      pointer("pointercancel", document, 100);
      expect(root.textContent).toContain("Order saved");
    });

    test("новые данные, пришедшие во время жеста, показаны после него", async () => {
      await openScreen();
      zenkit.entries.find(({ shortId }) => shortId === "t-food")!.displayString = "Новое название";
      layOut();
      pointer("pointerdown", handleOf(START[3]!), 140);
      pointer("pointermove", document, 5);
      clickButton(root, "Refresh");
      await pause();
      expect(queue()).toEqual(START);
      pointer("pointerup", document, 5);
      expect(queue()).toEqual([START[3], START[0], "Новое название", START[2]]);
      await shows("Order saved");
    });
  });
});

describe("изменения, сделанные в Zenkit", () => {
  const TILE = "Выбрать плитку";
  const FOOD = "Продукты на неделю";
  const CONTRACT = "Подписать договор аренды";
  const LAMP = "Лампочки для кухни";

  const entry = (shortId: string) => zenkit.entries.find((item) => item.shortId === shortId)!;
  const key = (listId: number) => `${priorityUuid(listId)}_number`;
  const close = (shortId: string) => (entry(shortId)["stage-uuid_categories"] = [1001]);
  const reopen = (shortId: string) => (entry(shortId)["stage-uuid_categories"] = [1000]);
  /** Zenkit даёт перенесённой задаче новый `shortId`, а значение сохраняет, если в новом списке есть такое поле. */
  const moveTo = (shortId: string, listId: number) => {
    const task = entry(shortId);
    const oldKey = key(task.listId as number);
    const value = task[oldKey];
    delete task[oldKey];
    Object.assign(task, { listId, shortId: `${shortId}-moved` });
    if (zenkit.elements.get(listId)!.some(({ uuid }) => uuid === priorityUuid(listId))) {
      task[key(listId)] = value;
    }
  };

  const refresh = async () => {
    clickButton(root, "Refresh");
    await vi.waitFor(() => expect(isDisabled(root, "Refresh")).toBe(false));
    expect(root.querySelector("[role=alert]")).toBeNull();
  };
  const waiting = () => {
    root.querySelectorAll<HTMLDetailsElement>(".tree details").forEach((details) => (details.open = true));
    return [...root.querySelectorAll(".tree .title")].map((link) => link.textContent);
  };
  const listOf = (title: string) =>
    byText(root, ".title", title)!.closest("li")!.querySelector(".list-name")!.textContent;

  beforeEach(async () => {
    start("/?view=priorities");
    await showsQueue(...START);
  });

  test("задачу закрыли и открыли снова: она вернулась на своё место", async () => {
    close("t-food");
    await refresh();
    expect(queue()).toEqual([TILE, CONTRACT, LAMP]);
    expect(waiting()).not.toContain(FOOD);
    reopen("t-food");
    await refresh();
    expect(queue()).toEqual(START);
  });

  test("место между прежними соседями остаётся и после перемещений, сделанных, пока задача закрыта", async () => {
    close("t-food");
    await refresh();
    drag(LAMP, 2);
    await shows("Order saved");
    expect(queue()).toEqual([TILE, LAMP, CONTRACT]);
    reopen("t-food");
    await refresh();
    expect(queue().filter((title) => title !== LAMP)).toEqual([TILE, FOOD, CONTRACT]);
  });

  test("задачу переименовали", async () => {
    entry("t-food").displayString = "Продукты на месяц";
    await refresh();
    expect(queue()).toEqual([TILE, "Продукты на месяц", CONTRACT, LAMP]);
  });

  test("задачу перенесли в список с полем приоритета", async () => {
    moveTo("t-food", LISTS.repair);
    await refresh();
    expect(queue()).toEqual(START);
    expect(listOf(FOOD)).toBe("Ремонт");
    drag(FOOD, 1);
    await shows("Order saved");
    expect(queue()).toEqual([FOOD, TILE, CONTRACT, LAMP]);
  });

  test("задачу перенесли в список без поля приоритета", async () => {
    moveTo("t-food", LISTS.project);
    await refresh();
    expect(queue()).toEqual([TILE, CONTRACT, LAMP]);
    expect(waiting()).toContain(FOOD);
  });

  test("создали новую задачу", async () => {
    zenkit.entries.push({ ...entry("t-coffee"), id: 900, shortId: "t-new", displayString: "Новая задача" });
    await refresh();
    expect(queue()).toEqual(START);
    expect(waiting()).toContain("Новая задача");
  });

  test("скопировали задачу вместе со значением: копия рядом, и её можно убрать отдельно", async () => {
    zenkit.entries.push({ ...entry("t-food"), id: 901, shortId: "t-food-copy", displayString: "Копия" });
    await refresh();
    expect(queue()).toEqual([TILE, FOOD, "Копия", CONTRACT, LAMP]);
    drag("Копия", 2);
    await shows("Order saved");
    expect(queue()).toEqual([TILE, "Копия", FOOD, CONTRACT, LAMP]);
    press("Remove: Копия");
    await vi.waitFor(() => expect(entry("t-food-copy")[key(LISTS.shopping)]).toBeNull());
    await shows("Order saved");
    expect(queue()).toEqual(START);
  });

  test("задачу удалили", async () => {
    zenkit.entries.splice(zenkit.entries.indexOf(entry("t-food")), 1);
    await refresh();
    expect(queue()).toEqual([TILE, CONTRACT, LAMP]);
    expect(waiting()).not.toContain(FOOD);
  });

  test("доступ к списку потерян: его задачи исчезли, порядок остальных прежний", async () => {
    zenkit.folders.forEach((folder) => {
      folder.lists = (folder.lists as { id: number }[]).filter(({ id }) => id !== LISTS.contracts);
    });
    await refresh();
    expect(queue()).toEqual([TILE, FOOD, LAMP]);
  });

  test("значение изменили в самом Zenkit", async () => {
    entry("t-lamp")[key(LISTS.shopping)] = 0.5;
    await refresh();
    expect(queue()).toEqual([LAMP, TILE, FOOD, CONTRACT]);
  });

  test("порядок в списке изменили: очередь прежняя", async () => {
    entry("t-lamp").sortOrder = "-100";
    entry("t-food").sortOrder = "100";
    await refresh();
    expect(queue()).toEqual(START);
  });

  test("перемещение в портале не меняет порядок в списке", async () => {
    const before = zenkit.entries.map(({ shortId, sortOrder }) => [shortId, sortOrder]);
    drag(LAMP, 1);
    await shows("Order saved");
    expect(zenkit.entries.map(({ shortId, sortOrder }) => [shortId, sortOrder])).toEqual(before);
  });

  describe("два портала", () => {
    let other: HTMLElement;
    const otherSaved = () => vi.waitFor(() => expect(other.textContent).toContain("Order saved"));

    beforeEach(async () => {
      other = document.createElement("main");
      document.body.append(other);
      startApp({ root: other, clock: () => now, fetch: zenkit.fetch });
      await vi.waitFor(() => expect(other.querySelectorAll(".queue-row")).toHaveLength(4));
    });

    test("переместили разные задачи: сохранены оба перемещения", async () => {
      drag(LAMP, 1);
      await shows("Order saved");
      dragTask(other, TILE, 4);
      await otherSaved();
      await refresh();
      expect(queue()).toEqual([LAMP, FOOD, CONTRACT, TILE]);
    });

    test("переместили одну и ту же: действует последнее", async () => {
      drag(CONTRACT, 1);
      await shows("Order saved");
      dragTask(other, CONTRACT, 4);
      await otherSaved();
      await refresh();
      expect(queue()).toEqual([TILE, FOOD, LAMP, CONTRACT]);
    });
  });
});

describe("возврат на экран приоритетов", () => {
  const MINUTES_5 = 5 * 60_000;
  const openScreen = async () => {
    start("/?view=priorities");
    await showsQueue(...START);
    requests.length = 0;
  };
  const waitUntilLoaded = () => vi.waitFor(() => expect(isDisabled(root, "Refresh")).toBe(false));

  test("из фона: данные старше 5 минут загружаются заново", async () => {
    await openScreen();
    now += MINUTES_5;
    returnToScreen();
    expect(loads()).toBe(0);
    now += 1;
    returnToScreen();
    returnToScreen();
    expect(root.textContent).toContain("Loading data from Zenkit…");
    expect(queue()).toEqual(START);
    await waitUntilLoaded();
    expect(loads()).toBe(1);
    expect(root.textContent).toContain("Data as of 20:05");
  });

  test("экран всё ещё скрыт: загрузки нет", async () => {
    await openScreen();
    now += MINUTES_5 + 1;
    const visibility = vi.spyOn(document, "visibilityState", "get").mockReturnValue("hidden");
    returnToScreen();
    visibility.mockRestore();
    expect(loads()).toBe(0);
  });

  test("с другой вкладки портала", async () => {
    await openScreen();
    clickLink(root, "Completed tasks");
    await showsReport("Friday, 25 December 2026");
    requests.length = 0;
    clickLink(root, "Cross-List Priorities");
    expect(loads()).toBe(0);
    clickLink(root, "Completed tasks");
    now += MINUTES_5 + 1;
    returnToScreen();
    expect(loads()).toBe(0);
    clickLink(root, "Cross-List Priorities");
    expect(loads()).toBe(1);
    await waitUntilLoaded();
  });

  test("пока идёт сохранение, данные не загружаются", async () => {
    await openScreen();
    let release: (() => void) | undefined;
    override = (_path, method) =>
      isWrite(method) ? new Promise((resolve) => (release = () => resolve(json({}, 403)))) : undefined;
    drag("Лампочки для кухни", 1);
    await vi.waitFor(() => expect(release).toBeDefined());
    now += MINUTES_5 + 1;
    expect(isDisabled(root, "Refresh")).toBe(true);
    returnToScreen();
    expect(loads()).toBe(0);
    override = () => undefined;
    release!();
    await shows("Zenkit does not allow changes to the list “Покупки”");
  });

  test("сообщение о сбое сохранения остаётся, «Refresh» его убирает", async () => {
    await openScreen();
    override = (_path, method) => (isWrite(method) ? json({}, 403) : undefined);
    drag("Лампочки для кухни", 1);
    await shows("Zenkit does not allow changes");
    now += MINUTES_5 + 1;
    returnToScreen();
    await waitUntilLoaded();
    expect(root.textContent).toContain("Zenkit does not allow changes");
    clickButton(root, "Refresh");
    await waitUntilLoaded();
    expect(root.textContent).not.toContain("Zenkit does not allow changes");
  });

  test("обновить не удалось: очередь и время прежние, «Retry» загружает снова", async () => {
    await openScreen();
    now += MINUTES_5 + 1;
    override = () => json({}, 404);
    returnToScreen();
    await shows("Could not get data from Zenkit: the request was rejected");
    expect(queue()).toEqual(START);
    expect(root.textContent).toContain("Data as of 20:00");
    override = () => undefined;
    drag("Лампочки для кухни", 1);
    await shows("Order saved");
    clickButton(root, "Retry");
    await waitUntilLoaded();
    expect(root.querySelector("[role=alert]")).toBeNull();
    expect(root.textContent).toContain("Data as of 20:05");
  });
});

describe("наступил следующий день", () => {
  test("отчёт за сегодня сменяется отчётом за новый день", async () => {
    start();
    await showsReport("Friday, 25 December 2026");
    now += DAY_MS;
    returnToScreen();
    await showsReport("Saturday, 26 December 2026");
    expect(root.querySelector("input")!.max).toBe("2026-12-26");
    expect(root.textContent).toContain("No completed tasks on this day");
  });

  test("отчёт с датой в адресе остаётся, а ограничение поля сдвигается", async () => {
    start("/?date=2026-12-24");
    await showsReport("Thursday, 24 December 2026");
    now += DAY_MS;
    returnToScreen();
    expect(root.querySelector("input")!.max).toBe("2026-12-26");
    // Отчёт не исчезает и не загружается заново, хотя его данные старше пяти минут.
    expect(root.textContent).toContain("Кофе");
    expect(loads()).toBe(1);

    now += DAY_MS;
    returnToScreen();
    expect(root.querySelector("input")!.max).toBe("2026-12-27");
  });

  test("отчёт за сегодняшнюю дату из адреса загружается заново: когда он загрузился, день ещё не кончился", async () => {
    start("/?date=2026-12-25");
    await showsReport("Friday, 25 December 2026");
    now += DAY_MS;
    returnToScreen();
    await vi.waitFor(() => expect(loads()).toBe(2));
    await showsReport("Friday, 25 December 2026");
    expect(address()).toBe("/?date=2026-12-25");
    expect(isDisabled(root, "Next day")).toBe(false);
  });

  test("данные, загруженные перед самой полуночью, после неё загружаются заново", async () => {
    now = new Date(2026, 11, 26).getTime() - 3 * 60_000;
    start("/?date=2026-12-25");
    await showsReport("Friday, 25 December 2026");
    now += 3 * 60_000;
    returnToScreen();
    await shows("Data as of 00:00");
    expect(heading()).toBe("Friday, 25 December 2026");
    expect(loads()).toBe(2);
  });

  test.each([
    ["America/New_York", "дата та же"],
    ["Asia/Vladivostok", "уже следующая дата"],
  ])("после смены часового пояса на %s отчёт строится заново (%s)", async (zone) => {
    start("/?date=2026-12-24");
    await showsReport("Thursday, 24 December 2026");
    expect(outline(root)).toContain("- ✓ Кофе 11:00");
    process.env.TZ = zone;
    try {
      const coffee = new Date(Date.UTC(2026, 11, 24, 10)).toTimeString().slice(0, 5);
      returnToScreen();
      await vi.waitFor(() => expect(outline(root)).toContain(`- ✓ Кофе ${coffee}`));
      expect(heading()).toBe("Thursday, 24 December 2026");
    } finally {
      process.env.TZ = "Europe/Berlin";
    }
  });

  test("дата в адресе, которая была будущей, открывает отчёт, когда наступит", async () => {
    start("/?date=2026-12-26");
    await shows("A future date cannot be selected");
    now += DAY_MS;
    returnToScreen();
    await showsReport("Saturday, 26 December 2026");
  });

  test("отчёт сменяется и тогда, когда окно всё время было на экране", async () => {
    now = new Date(2026, 11, 26).getTime() - 100;
    start();
    await showsReport("Friday, 25 December 2026");
    now += 100;
    await showsReport("Saturday, 26 December 2026");
  });

  test("день проверяется и при возврате фокуса в окно", async () => {
    start();
    await showsReport("Friday, 25 December 2026");
    now += DAY_MS;
    window.dispatchEvent(new Event("focus"));
    await showsReport("Saturday, 26 December 2026");
  });

  test("в тот же день возврат на экран ничего не загружает", async () => {
    start();
    await showsReport("Friday, 25 December 2026");
    now += 6 * 60_000 - 1;
    returnToScreen();
    await new Promise((resolve) => setTimeout(resolve, 10));
    expect(loads()).toBe(1);
  });

  test("введённый, но не сохранённый ключ не пропадает", () => {
    start("/", null);
    root.querySelector("input")!.value = "typed";
    now += DAY_MS;
    returnToScreen();
    expect(root.querySelector("input")!.value).toBe("typed");
    expect(byText(root, "h1", "Zenkit key")).not.toBeNull();
  });
});
