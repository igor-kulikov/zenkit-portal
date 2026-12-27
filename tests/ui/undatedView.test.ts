import { expect, test, vi } from "vitest";
import type { UndatedItem } from "../../src/report/model";
import { undatedView } from "../../src/ui/undatedView";
import type { UndatedState } from "../../src/ui/undatedView";
import { clickButton, clickLink, hasButton, outline, taskLinks } from "./screen";

const navigate = vi.fn();
const onRetry = vi.fn();
const show = (state: UndatedState) => undatedView({ state, navigate, onRetry });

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
    { status: "ready", items: [] },
    { status: "incomplete", failedLists: ["Дача"] },
    { status: "error", reason: "offline" },
  ];
  for (const state of states) {
    const view = show(state);
    expect(view.querySelector("h1")?.textContent).toBe("Закрытые элементы без даты");
    expect(view.textContent).toContain("Zenkit не хранит, когда они закрыты");
    clickLink(view, "Вернуться к отчёту");
    expect(navigate).toHaveBeenLastCalledWith({ view: "report", date: null });
  }
});

test("загрузка предупреждает, что ждать придётся долго", () => {
  const view = show({ status: "loading" });
  expect(view.textContent).toContain("Загружаем данные из Zenkit…");
  expect(view.textContent).toContain("Это займёт 1–2 минуты: Zenkit ограничивает число запросов");
});

test("количество и перечень; задача, у которой без даты только подзадачи, приглушена", () => {
  const items = [item(2, "a", null), item(2, "a", "x"), item(2, "a", "x"), item(1, "b", "y"), item(1, "c", null)];
  const view = show({ status: "ready", items });
  expect(view.querySelector(".total")?.textContent).toBe("2 задачи и 3 подзадачи");
  expect(outline(view)).toEqual([
    "# Список 2",
    "Задача a",
    "- x",
    "- x",
    "# Список 1",
    "(Задача b)",
    "- y",
    "Задача c",
  ]);
  expect(taskLinks(view)).toEqual([
    ["Задача a", "https://todo.zenkit.com/i/l2/a"],
    ["Задача b", "https://todo.zenkit.com/i/l1/b"],
    ["Задача c", "https://todo.zenkit.com/i/l1/c"],
  ]);
});

test("элементов без даты нет", () => {
  const view = show({ status: "ready", items: [] });
  expect(view.textContent).toContain("Элементов без даты нет");
  expect(view.querySelector(".total")).toBeNull();
});

test("загрузилось не всё: вместо количества — причина, списки и «Повторить»", () => {
  const view = show({ status: "incomplete", failedLists: ["Дача", "Проект"] });
  const alert = view.querySelector("[role=alert]")!;
  expect(alert.textContent).toContain("Не удалось загрузить всю историю Zenkit");
  expect([...alert.querySelectorAll("li")].map((node) => node.textContent)).toEqual(["Дача", "Проект"]);
  expect(view.querySelector(".total")).toBeNull();
  clickButton(view, "Повторить");
  expect(onRetry).toHaveBeenCalled();
});

test("ошибка всей загрузки", () => {
  const view = show({ status: "error", reason: "unavailable" });
  expect(view.querySelector("[role=alert] p")?.textContent).toBe(
    "Не удалось получить данные из Zenkit: сервис не отвечает",
  );
  expect(hasButton(view, "Повторить")).toBe(true);
});
