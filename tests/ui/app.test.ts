import { afterEach, beforeEach, describe, expect, test, vi } from "vitest";
import type { MockInstance } from "vitest";
import { startApp } from "../../src/ui/app";
import { createFakeZenkit, FAKE_NOW, json, LISTS, priorityUuid, WRONG_KEY } from "../fake/fakeZenkit";
import type { FakeZenkit, Override } from "../fake/fakeZenkit";
import { byText, clickButton, clickLink, hasButton, hasLink, isDisabled, outline, submitKey } from "./screen";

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
    expect(root.textContent).toContain("Данные получены в");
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
    expect(root.textContent).toContain("Загружаем данные из Zenkit…");
    await showsReport("25 декабря 2026, пятница");
    expect(outline(root)).toEqual([
      "# Покупки",
      "✓ Подарок на день рождения 13:05",
      "(Продукты на неделю открыта)",
      "- ✓ Молоко безлактозное 19:00",
      "- ✓ Хлеб 19:20",
      "# Ремонт",
      expect.stringMatching(/^✓ Покрасить стены .* 16:30$/),
    ]);
  });

  test("дата из адреса", async () => {
    start("/?date=2026-12-24");
    await showsReport("24 декабря 2026, четверг");
    expect(outline(root)).toEqual([
      "# Покупки",
      "(Продукты на неделю открыта)",
      "- ✓ Кофе 11:00",
      "# Ремонт",
      "✓ <img src=x onerror=alert(1)> Повесить полку 09:00",
      expect.stringMatching(/^\(Покрасить стены .* закрыта\)$/),
      "- ✓ Купить краску 10:00",
    ]);
  });

  test("неверная дата в адресе: запросов нет, «Сегодня» открывает отчёт", async () => {
    start("/?date=2099-01-01");
    await shows("Нельзя выбрать будущую дату");
    expect(requests).toEqual([]);
    clickButton(root, "Сегодня");
    await showsReport("25 декабря 2026, пятница");
    expect(address()).toBe("/");
  });

  test("«Обновить» загружает данные заново, переход между днями — нет", async () => {
    start("/?date=2026-12-24");
    await showsReport("24 декабря 2026, четверг");
    pickDate("2026-12-25");
    await showsReport("25 декабря 2026, пятница");
    expect(loads()).toBe(1);

    now += 60_000;
    clickButton(root, "Обновить");
    await shows("Данные получены в 20:01");
    expect(loads()).toBe(2);
  });

  test("часть списков не загрузилась", async () => {
    override = (path) => (path === "/lists/11/elements" ? json({}, 404) : undefined);
    start();
    await shows("Отчёт неполный. Не загружены списки:");
    expect(root.querySelector("[role=alert] li")?.textContent).toBe("Ремонт");
    expect(outline(root)).toContain("# Покупки");
  });

  test("после ошибки «Повторить» показывает отчёт", async () => {
    override = () => json({}, 404);
    start();
    await shows("Не удалось получить данные из Zenkit: запрос отклонён");
    override = () => undefined;
    clickButton(root, "Повторить");
    await showsReport("25 декабря 2026, пятница");
  });

  test("нет интернета", async () => {
    const onLine = vi.spyOn(navigator, "onLine", "get").mockReturnValue(false);
    override = () => Promise.reject(new TypeError("Failed to fetch"));
    start();
    await shows("Нет соединения с интернетом");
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
    await showsReport("24 декабря 2026, четверг");

    slow[0]!(undefined);
    await new Promise((resolve) => setTimeout(resolve, 20));
    expect(heading()).toBe("24 декабря 2026, четверг");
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
    await showsReport("24 декабря 2026, четверг");
    fail();
    await new Promise((resolve) => setTimeout(resolve, 20));
    expect(heading()).toBe("24 декабря 2026, четверг");
  });
});

describe("соседние дни", () => {
  test("на два дня назад и обратно к сегодняшнему", async () => {
    start();
    await showsReport("25 декабря 2026, пятница");
    clickButton(root, "Предыдущий день");
    await showsReport("24 декабря 2026, четверг");
    expect(address()).toBe("/?date=2026-12-24");
    clickButton(root, "Предыдущий день");
    await showsReport("23 декабря 2026, среда");
    clickButton(root, "Следующий день");
    await showsReport("24 декабря 2026, четверг");
    expect(outline(root)).toContain("- ✓ Кофе 11:00");
    clickButton(root, "Следующий день");
    await showsReport("25 декабря 2026, пятница");
    expect(address()).toBe("/");
    expect(isDisabled(root, "Следующий день")).toBe(true);
  });

  test("неделю назад портал листает за две загрузки", async () => {
    start();
    await showsReport("25 декабря 2026, пятница");
    for (let days = 1; days <= 8; days++) {
      clickButton(root, "Предыдущий день");
    }
    await showsReport("17 декабря 2026, четверг");
    expect(loads()).toBe(2);
    clickButton(root, "Предыдущий день");
    await showsReport("16 декабря 2026, среда");
    expect(loads()).toBe(3);
  });
});

describe("переходы", () => {
  test("«Назад» и «Вперёд» переключают экраны и дни", async () => {
    start();
    await showsReport("25 декабря 2026, пятница");
    pickDate("2026-12-24");
    await showsReport("24 декабря 2026, четверг");
    expect(address()).toBe("/?date=2026-12-24");
    clickLink(root, "Ключ Zenkit");
    expect(address()).toBe("/?view=settings");
    expect(heading()).toBe("Ключ Zenkit");

    history.back();
    await showsReport("24 декабря 2026, четверг");
    history.back();
    await showsReport("25 декабря 2026, пятница");
    history.forward();
    await showsReport("24 декабря 2026, четверг");
  });

  test("сегодняшняя дата, выбранная в поле, открывает адрес без даты", async () => {
    start("/?date=2026-12-24");
    pickDate("2026-12-25");
    expect(address()).toBe("/");
    await showsReport("25 декабря 2026, пятница");
  });

  test("повторное «Сегодня» не добавляет записей в историю", async () => {
    start();
    const length = history.length;
    clickButton(root, "Сегодня");
    expect(history.length).toBe(length);
    await showsReport("25 декабря 2026, пятница");
  });
});

describe("элементы без даты", () => {
  test("перечень и возврат к отчёту", async () => {
    start();
    await showsReport("25 декабря 2026, пятница");
    clickLink(root, "Элементы без даты закрытия");
    expect(address()).toBe("/?view=undated");
    await shows("1 задача и 2 подзадачи");
    expect(outline(root)).toEqual(["# Покупки", "Список из старого приложения", "- Лампочки", "- Батарейки"]);
    clickLink(root, "Вернуться к отчёту");
    await showsReport("25 декабря 2026, пятница");
  });

  test("при неполной загрузке количества нет, «Повторить» загружает заново", async () => {
    override = (path) => (path.startsWith("/workspaces/3/") ? json({}, 404) : undefined);
    start("/?view=undated");
    await shows("Не удалось загрузить всю историю Zenkit");
    expect(root.querySelector("[role=alert] li")?.textContent).toBe("папка «Пустая папка»");
    expect(root.textContent).not.toContain("1 задача");
    override = () => undefined;
    clickButton(root, "Повторить");
    await shows("1 задача и 2 подзадачи");
  });
});

describe("ключ", () => {
  test("без ключа по любому адресу открыт экран ключа, после сохранения — запрошенный экран", async () => {
    start("/?date=2026-12-24", null);
    expect(heading()).toBe("Ключ Zenkit");
    expect(requests).toEqual([]);

    submitKey(root, `  ${KEY}\n`);
    await showsReport("24 декабря 2026, четверг");
    expect(localStorage.getItem(STORAGE_NAME)).toBe(KEY);
    expect(address()).toBe("/?date=2026-12-24");
  });

  test("после сохранения на самом экране ключа открыт отчёт за сегодня", async () => {
    start("/?view=settings", null);
    submitKey(root, KEY);
    await showsReport("25 декабря 2026, пятница");
    expect(address()).toBe("/");
  });

  test("пустое поле", async () => {
    start("/", null);
    submitKey(root, "  ");
    await shows("Введите ключ");
    expect(requests).toEqual([]);
  });

  test("неверный ключ не заменяет сохранённый", async () => {
    start("/?view=settings");
    submitKey(root, WRONG_KEY);
    await shows("Zenkit не принял ключ");
    expect(localStorage.getItem(STORAGE_NAME)).toBe(KEY);
    clickLink(root, "Вернуться к отчёту");
    await showsReport("25 декабря 2026, пятница");
  });

  test("при другой ошибке ключ не сохраняется", async () => {
    override = () => json({}, 404);
    start("/", null);
    submitKey(root, KEY);
    await shows("Не удалось получить данные из Zenkit: запрос отклонён");
    expect(localStorage.getItem(STORAGE_NAME)).toBeNull();
  });

  test("отозванный ключ: экран ключа с причиной, после нового ключа — запрошенный экран", async () => {
    start("/?view=undated", WRONG_KEY);
    await shows("Zenkit не принял ключ");
    expect(heading()).toBe("Ключ Zenkit");
    expect(root.textContent).toContain("Ключ сохранён");
    submitKey(root, KEY);
    await shows("1 задача и 2 подзадачи");
  });

  test("удаление убирает ключ и загруженные данные", async () => {
    start();
    await showsReport("25 декабря 2026, пятница");
    clickLink(root, "Ключ Zenkit");
    clickButton(root, "Удалить ключ с этого устройства");

    expect(localStorage.getItem(STORAGE_NAME)).toBeNull();
    expect(heading()).toBe("Ключ Zenkit");
    expect(root.textContent).not.toContain("Ключ сохранён");
    expect(hasLink(root, "Вернуться к отчёту")).toBe(false);
    expect(hasButton(root, "Удалить ключ с этого устройства")).toBe(false);

    const before = loads();
    submitKey(root, KEY);
    await showsReport("25 декабря 2026, пятница");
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
    clickButton(root, "Удалить ключ с этого устройства");
    answer();
    await new Promise((resolve) => setTimeout(resolve, 20));
    expect(localStorage.getItem(STORAGE_NAME)).toBeNull();
    expect(heading()).toBe("Ключ Zenkit");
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
      await showsReport("25 декабря 2026, пятница");
      changeElsewhere(null);
      expect(heading()).toBe("Ключ Zenkit");
      expect(root.textContent).not.toContain("Ключ сохранён");
      expect(root.textContent).not.toContain("Подарок");
    });

    test("сохранила ключ: открыт запрошенный экран", async () => {
      start("/?date=2026-12-24", null);
      changeElsewhere(KEY);
      await showsReport("24 декабря 2026, четверг");
    });

    test("записала то же самое или другую запись: ничего не меняется", async () => {
      start();
      await showsReport("25 декабря 2026, пятница");
      changeElsewhere(KEY);
      window.dispatchEvent(new StorageEvent("storage", { key: "zenkit-portal.request-times" }));
      expect(root.textContent).toContain("Подарок");
      expect(loads()).toBe(1);
    });
  });

  test("сохранённого ключа нет в HTML ни одного экрана", async () => {
    start();
    await showsReport("25 декабря 2026, пятница");
    expect(document.documentElement.outerHTML).not.toContain(KEY);
    clickLink(root, "Ключ Zenkit");
    expect(document.documentElement.outerHTML).not.toContain(KEY);
    expect(root.querySelector("input")!.value).toBe("");
    clickLink(root, "Вернуться к отчёту");
    clickLink(root, "Элементы без даты закрытия");
    await shows("1 задача и 2 подзадачи");
    expect(document.documentElement.outerHTML).not.toContain(KEY);
  });
});

const pause = () => new Promise((resolve) => setTimeout(resolve, 20));

/** Названия вкладок; открытая — в квадратных скобках. */
const tabs = () =>
  [...root.querySelectorAll('nav[aria-label="Разделы портала"] a')].map((link) =>
    link.getAttribute("aria-current") === "page" ? `[${link.textContent}]` : link.textContent,
  );
const queue = () => [...root.querySelectorAll(".queue-row .title")].map((link) => link.textContent);
const showsQueue = (...titles: string[]) => vi.waitFor(() => expect(queue()).toEqual(titles));
const press = (label: string) => root.querySelector<HTMLButtonElement>(`button[aria-label="${label}"]`)!.click();
const START = ["Выбрать плитку", "Продукты на неделю", "Подписать договор аренды", "Лампочки для кухни"];
const isWrite = (method: string) => method === "PUT";

describe("вкладки", () => {
  test("портал открывается на закрытых задачах, вкладка в адресе", async () => {
    start();
    expect(tabs()).toEqual(["[Закрытые задачи]", "Приоритизация"]);
    await showsReport("25 декабря 2026, пятница");
    clickLink(root, "Приоритизация");
    expect(address()).toBe("/?view=priorities");
    expect(tabs()).toEqual(["Закрытые задачи", "[Приоритизация]"]);
    expect(heading()).toBe("Приоритизация задач");
    await showsQueue(...START);
  });

  test("обновление страницы оставляет вкладку приоритетов, возврат открывает отчёт за сегодня", async () => {
    start("/?view=priorities");
    expect(tabs()).toEqual(["Закрытые задачи", "[Приоритизация]"]);
    await showsQueue(...START);
    clickLink(root, "Закрытые задачи");
    expect(address()).toBe("/");
    await showsReport("25 декабря 2026, пятница");
  });

  test("возврат к выбранному дню", async () => {
    start();
    pickDate("2026-12-24");
    clickLink(root, "Приоритизация");
    clickLink(root, "Закрытые задачи");
    await showsReport("24 декабря 2026, четверг");
    expect(address()).toBe("/?date=2026-12-24");
  });

  test.each([
    ["/", "26 декабря 2026, суббота", "/"],
    ["/?date=2026-12-25", "25 декабря 2026, пятница", "/?date=2026-12-25"],
  ])("возврат к %s после полуночи — %s", async (url, day, expected) => {
    start(url);
    await showsReport("25 декабря 2026, пятница");
    clickLink(root, "Приоритизация");
    await showsQueue(...START);
    now += DAY_MS;
    clickLink(root, "Закрытые задачи");
    await showsReport(day);
    expect(address()).toBe(expected);
  });

  test("экран элементов без даты — на вкладке отчёта, она ведёт к отчёту", async () => {
    start("/?date=2026-12-24");
    clickLink(root, "Элементы без даты закрытия");
    expect(tabs()).toEqual(["[Закрытые задачи]", "Приоритизация"]);
    clickLink(root, "Приоритизация");
    clickLink(root, "Закрытые задачи");
    await showsReport("24 декабря 2026, четверг");
  });

  test("«Назад» и «Вперёд» переключают вкладки", async () => {
    start("/?date=2026-12-24");
    clickLink(root, "Приоритизация");
    await showsQueue(...START);
    history.back();
    await showsReport("24 декабря 2026, четверг");
    history.forward();
    await showsQueue(...START);
    expect(tabs()).toEqual(["Закрытые задачи", "[Приоритизация]"]);
  });

  test("без ключа и на экране ключа вкладок нет", async () => {
    start("/?view=priorities", null);
    expect(heading()).toBe("Ключ Zenkit");
    expect(tabs()).toEqual([]);
    submitKey(root, KEY);
    await showsQueue(...START);
    expect(tabs()).toHaveLength(2);
    clickLink(root, "Ключ Zenkit");
    expect(tabs()).toEqual([]);
    clickLink(root, "Вернуться к отчёту");
    await showsReport("25 декабря 2026, пятница");
    expect(hasLink(root, "Ключ Zenkit")).toBe(true);
  });

  test("вкладки видны при загрузке и при ошибке", async () => {
    override = () => json({}, 404);
    start("/?view=priorities");
    expect(root.textContent).toContain("Загружаем данные из Zenkit…");
    expect(tabs()).toHaveLength(2);
    await shows("Не удалось получить данные из Zenkit: запрос отклонён");
    expect(tabs()).toHaveLength(2);
    expect(hasLink(root, "Ключ Zenkit")).toBe(true);
    override = () => undefined;
    clickButton(root, "Повторить");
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
    press("В начало: Лампочки для кухни");
    const moved = [START[3]!, ...START.slice(0, 3)];
    expect(queue()).toEqual(moved);
    expect(root.textContent).toContain("Сохраняем…");
    await shows("Порядок сохранён");
    // Другое устройство видит тот же порядок.
    const other = document.createElement("main");
    startApp({ root: other, clock: () => now, fetch: zenkit.fetch });
    await vi.waitFor(() =>
      expect([...other.querySelectorAll(".queue-row .title")].map((link) => link.textContent)).toEqual(moved),
    );
  });

  test("сохранение продолжается на другой вкладке", async () => {
    await openScreen();
    let release = () => {};
    override = (_path, method) =>
      isWrite(method) ? new Promise((_resolve, reject) => (release = () => reject(new Error()))) : undefined;
    press("В начало: Лампочки для кухни");
    press("Убрать: Продукты на неделю");
    clickLink(root, "Закрытые задачи");
    await showsReport("25 декабря 2026, пятница");
    override = () => undefined;
    release();
    const food = zenkit.entries.find(({ shortId }) => shortId === "t-food")!;
    await vi.waitFor(() => expect(food["00000000-0000-4000-8000-000000000010_number"]).toBeNull(), 3000);
    expect(heading()).toBe("25 декабря 2026, пятница");
    clickLink(root, "Приоритизация");
    expect(root.textContent).toContain("Порядок сохранён");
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
    press("В начало: Лампочки для кухни");
    expect(leaving()).toBe(true);
    clickLink(root, "Закрытые задачи");
    expect(leaving()).toBe(true);
    clickLink(root, "Приоритизация");
    await shows("Порядок сохранён");
    expect(leaving()).toBe(false);
  });

  test("сбой: сообщение, которое можно закрыть", async () => {
    await openScreen();
    override = (_path, method) => (isWrite(method) ? json({}, 403) : undefined);
    press("В начало: Лампочки для кухни");
    await shows("Zenkit не разрешает изменять список «Покупки»");
    expect(queue()).toEqual(START);
    clickButton(root, "Закрыть");
    expect(root.querySelector("[role=alert]")).toBeNull();
  });

  test("непринятый ключ открывает экран ключа, после нового — снова приоритеты", async () => {
    start("/?view=priorities", WRONG_KEY);
    await shows("Zenkit не принял ключ");
    expect(heading()).toBe("Ключ Zenkit");
    submitKey(root, KEY);
    await showsQueue(...START);
  });

  test("ключ отозвали во время работы: экран ключа вместо сообщения о сбое", async () => {
    await openScreen();
    override = () => json({}, 401);
    press("В начало: Лампочки для кухни");
    await shows("Zenkit не принял ключ");
    expect(heading()).toBe("Ключ Zenkit");
    expect(root.textContent).not.toContain("Порядок не сохранён");
  });

  test("ключ отозвали, пока открыта другая вкладка: она остаётся, экран ключа — при возврате", async () => {
    await openScreen();
    clickLink(root, "Закрытые задачи");
    await showsReport("25 декабря 2026, пятница");
    clickLink(root, "Приоритизация");
    override = () => json({}, 401);
    press("В начало: Лампочки для кухни");
    clickLink(root, "Закрытые задачи");
    await pause();
    expect(heading()).toBe("25 декабря 2026, пятница");
    clickLink(root, "Приоритизация");
    await shows("Zenkit не принял ключ");
  });

  test("после удаления и смены ключа во время сохранения прежние задачи не появляются", async () => {
    await openScreen();
    const releases: (() => void)[] = [];
    override = (_path, method) =>
      isWrite(method) ? new Promise((resolve) => releases.push(() => resolve(json({}, 404)))) : undefined;
    press("В начало: Лампочки для кухни");
    press("Убрать: Продукты на неделю");
    await vi.waitFor(() => expect(releases).toHaveLength(1));
    clickLink(root, "Ключ Zenkit");
    clickButton(root, "Удалить ключ с этого устройства");
    releases[0]!();
    await pause();
    expect(heading()).toBe("Ключ Zenkit");
    expect(root.textContent).not.toContain("Лампочки");
    expect(releases).toHaveLength(1);

    zenkit.entries.length = 0;
    override = () => undefined;
    submitKey(root, "another-key");
    await showsReport("25 декабря 2026, пятница");
    clickLink(root, "Приоритизация");
    expect(root.textContent).not.toContain("Лампочки");
    await shows("Открытых задач нет");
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
      await shows("Порядок сохранён");
      expect(queue()).toEqual(expected);
      expect(requests).toContain("/lists/20/entries/t-slides");
    });

    test("результат сохранения, пришедший во время жеста, показан после него", async () => {
      await openScreen();
      press("В начало: Лампочки для кухни");
      layOut();
      pointer("pointerdown", handleOf(START[0]!), 60);
      pointer("pointermove", document, 100);
      await pause();
      expect(root.textContent).toContain("Сохраняем…");
      pointer("pointercancel", document, 100);
      expect(root.textContent).toContain("Порядок сохранён");
    });

    test("новые данные, пришедшие во время жеста, показаны после него", async () => {
      await openScreen();
      zenkit.entries.find(({ shortId }) => shortId === "t-food")!.displayString = "Новое название";
      layOut();
      pointer("pointerdown", handleOf(START[3]!), 140);
      pointer("pointermove", document, 5);
      clickButton(root, "Обновить");
      await pause();
      expect(queue()).toEqual(START);
      pointer("pointerup", document, 5);
      expect(queue()).toEqual([START[3], START[0], "Новое название", START[2]]);
      await shows("Порядок сохранён");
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
    clickButton(root, "Обновить");
    await vi.waitFor(() => expect(isDisabled(root, "Обновить")).toBe(false));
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
    press(`Выше: ${LAMP}`);
    await shows("Порядок сохранён");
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
    press(`В начало: ${FOOD}`);
    await shows("Порядок сохранён");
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
    press("Выше: Копия");
    await shows("Порядок сохранён");
    expect(queue()).toEqual([TILE, "Копия", FOOD, CONTRACT, LAMP]);
    press("Убрать: Копия");
    await vi.waitFor(() => expect(entry("t-food-copy")[key(LISTS.shopping)]).toBeNull());
    await shows("Порядок сохранён");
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
    press(`В начало: ${LAMP}`);
    await shows("Порядок сохранён");
    expect(zenkit.entries.map(({ shortId, sortOrder }) => [shortId, sortOrder])).toEqual(before);
  });

  describe("два портала", () => {
    let other: HTMLElement;
    const pressOther = (label: string) => other.querySelector<HTMLButtonElement>(`button[aria-label="${label}"]`)!.click();
    const otherSaved = () => vi.waitFor(() => expect(other.textContent).toContain("Порядок сохранён"));

    beforeEach(async () => {
      other = document.createElement("main");
      startApp({ root: other, clock: () => now, fetch: zenkit.fetch });
      await vi.waitFor(() => expect(other.querySelectorAll(".queue-row")).toHaveLength(4));
    });

    test("переместили разные задачи: сохранены оба перемещения", async () => {
      press(`В начало: ${LAMP}`);
      await shows("Порядок сохранён");
      pressOther(`В конец: ${TILE}`);
      await otherSaved();
      await refresh();
      expect(queue()).toEqual([LAMP, FOOD, CONTRACT, TILE]);
    });

    test("переместили одну и ту же: действует последнее", async () => {
      press(`В начало: ${CONTRACT}`);
      await shows("Порядок сохранён");
      pressOther(`В конец: ${CONTRACT}`);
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
  const waitUntilLoaded = () => vi.waitFor(() => expect(isDisabled(root, "Обновить")).toBe(false));

  test("из фона: данные старше 5 минут загружаются заново", async () => {
    await openScreen();
    now += MINUTES_5;
    returnToScreen();
    expect(loads()).toBe(0);
    now += 1;
    returnToScreen();
    returnToScreen();
    expect(root.textContent).toContain("Загружаем данные из Zenkit…");
    expect(queue()).toEqual(START);
    await waitUntilLoaded();
    expect(loads()).toBe(1);
    expect(root.textContent).toContain("Данные получены в 20:05");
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
    clickLink(root, "Закрытые задачи");
    await showsReport("25 декабря 2026, пятница");
    requests.length = 0;
    clickLink(root, "Приоритизация");
    expect(loads()).toBe(0);
    clickLink(root, "Закрытые задачи");
    now += MINUTES_5 + 1;
    returnToScreen();
    expect(loads()).toBe(0);
    clickLink(root, "Приоритизация");
    expect(loads()).toBe(1);
    await waitUntilLoaded();
  });

  test("пока идёт сохранение, данные не загружаются", async () => {
    await openScreen();
    let release: (() => void) | undefined;
    override = (_path, method) =>
      isWrite(method) ? new Promise((resolve) => (release = () => resolve(json({}, 403)))) : undefined;
    press("В начало: Лампочки для кухни");
    await vi.waitFor(() => expect(release).toBeDefined());
    now += MINUTES_5 + 1;
    expect(isDisabled(root, "Обновить")).toBe(true);
    returnToScreen();
    expect(loads()).toBe(0);
    override = () => undefined;
    release!();
    await shows("Zenkit не разрешает изменять список «Покупки»");
  });

  test("сообщение о сбое сохранения остаётся, «Обновить» его убирает", async () => {
    await openScreen();
    override = (_path, method) => (isWrite(method) ? json({}, 403) : undefined);
    press("В начало: Лампочки для кухни");
    await shows("Zenkit не разрешает изменять");
    now += MINUTES_5 + 1;
    returnToScreen();
    await waitUntilLoaded();
    expect(root.textContent).toContain("Zenkit не разрешает изменять");
    clickButton(root, "Обновить");
    await waitUntilLoaded();
    expect(root.textContent).not.toContain("Zenkit не разрешает изменять");
  });

  test("обновить не удалось: очередь и время прежние, «Повторить» загружает снова", async () => {
    await openScreen();
    now += MINUTES_5 + 1;
    override = () => json({}, 404);
    returnToScreen();
    await shows("Не удалось получить данные из Zenkit: запрос отклонён");
    expect(queue()).toEqual(START);
    expect(root.textContent).toContain("Данные получены в 20:00");
    override = () => undefined;
    press("В начало: Лампочки для кухни");
    await shows("Порядок сохранён");
    clickButton(root, "Повторить");
    await waitUntilLoaded();
    expect(root.querySelector("[role=alert]")).toBeNull();
    expect(root.textContent).toContain("Данные получены в 20:05");
  });
});

describe("наступил следующий день", () => {
  test("отчёт за сегодня сменяется отчётом за новый день", async () => {
    start();
    await showsReport("25 декабря 2026, пятница");
    now += DAY_MS;
    returnToScreen();
    await showsReport("26 декабря 2026, суббота");
    expect(root.querySelector("input")!.max).toBe("2026-12-26");
    expect(root.textContent).toContain("За этот день закрытых задач нет");
  });

  test("отчёт с датой в адресе остаётся, а ограничение поля сдвигается", async () => {
    start("/?date=2026-12-24");
    await showsReport("24 декабря 2026, четверг");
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
    await showsReport("25 декабря 2026, пятница");
    now += DAY_MS;
    returnToScreen();
    await vi.waitFor(() => expect(loads()).toBe(2));
    await showsReport("25 декабря 2026, пятница");
    expect(address()).toBe("/?date=2026-12-25");
    expect(isDisabled(root, "Следующий день")).toBe(false);
  });

  test("данные, загруженные перед самой полуночью, после неё загружаются заново", async () => {
    now = new Date(2026, 11, 26).getTime() - 3 * 60_000;
    start("/?date=2026-12-25");
    await showsReport("25 декабря 2026, пятница");
    now += 3 * 60_000;
    returnToScreen();
    await shows("Данные получены в 00:00");
    expect(heading()).toBe("25 декабря 2026, пятница");
    expect(loads()).toBe(2);
  });

  test.each([
    ["America/New_York", "дата та же"],
    ["Asia/Vladivostok", "уже следующая дата"],
  ])("после смены часового пояса на %s отчёт строится заново (%s)", async (zone) => {
    start("/?date=2026-12-24");
    await showsReport("24 декабря 2026, четверг");
    expect(outline(root)).toContain("- ✓ Кофе 11:00");
    process.env.TZ = zone;
    try {
      const coffee = new Date(Date.UTC(2026, 11, 24, 10)).toTimeString().slice(0, 5);
      returnToScreen();
      await vi.waitFor(() => expect(outline(root)).toContain(`- ✓ Кофе ${coffee}`));
      expect(heading()).toBe("24 декабря 2026, четверг");
    } finally {
      process.env.TZ = "Europe/Berlin";
    }
  });

  test("дата в адресе, которая была будущей, открывает отчёт, когда наступит", async () => {
    start("/?date=2026-12-26");
    await shows("Нельзя выбрать будущую дату");
    now += DAY_MS;
    returnToScreen();
    await showsReport("26 декабря 2026, суббота");
  });

  test("отчёт сменяется и тогда, когда окно всё время было на экране", async () => {
    now = new Date(2026, 11, 26).getTime() - 100;
    start();
    await showsReport("25 декабря 2026, пятница");
    now += 100;
    await showsReport("26 декабря 2026, суббота");
  });

  test("день проверяется и при возврате фокуса в окно", async () => {
    start();
    await showsReport("25 декабря 2026, пятница");
    now += DAY_MS;
    window.dispatchEvent(new Event("focus"));
    await showsReport("26 декабря 2026, суббота");
  });

  test("в тот же день возврат на экран ничего не загружает", async () => {
    start();
    await showsReport("25 декабря 2026, пятница");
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
    expect(byText(root, "h1", "Ключ Zenkit")).not.toBeNull();
  });
});
