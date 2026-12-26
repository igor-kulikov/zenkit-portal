import { afterEach, beforeEach, describe, expect, test, vi } from "vitest";
import type { MockInstance } from "vitest";
import { startApp } from "../../src/ui/app";
import { FAKE_NOW, fakeZenkit, json, WRONG_KEY } from "../fake/fakeZenkit";
import { byText, clickButton, clickLink, hasButton, hasLink, isDisabled, outline, submitKey } from "./screen";

const KEY = "good-secret-key";
const STORAGE_NAME = "zenkit-portal.api-key";
const DAY_MS = 86_400_000;

let root: HTMLElement;
let now: number;
/** Ответ вместо обычного; меняется по ходу теста. */
let override: (path: string) => Response | Promise<Response> | undefined;
let requests: string[];
let listeners: MockInstance<(type: string, listener: EventListenerOrEventListenerObject) => void>[];

beforeEach(() => {
  localStorage.clear();
  root = document.createElement("main");
  document.body.replaceChildren(root);
  now = FAKE_NOW;
  override = () => undefined;
  requests = [];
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
  startApp({
    root,
    clock: () => now,
    fetch: fakeZenkit((path) => {
      requests.push(path);
      return override(path);
    }),
  });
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
