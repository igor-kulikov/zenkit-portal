import { afterEach, expect, test, vi } from "vitest";
import { keyView } from "../../src/ui/keyView";
import type { KeyViewOptions } from "../../src/ui/keyView";
import { clickButton, clickLink, hasButton, hasLink, submitKey } from "./screen";

function show(options: Partial<KeyViewOptions> = {}) {
  const callbacks = {
    onSave: vi.fn(async (_key: string): Promise<string | null> => null),
    onDelete: vi.fn(),
    navigate: vi.fn(),
  };
  const view = keyView({ hasSavedKey: false, message: null, ...callbacks, ...options });
  document.body.replaceChildren(view);
  return { view, ...callbacks };
}

const alertText = () => document.querySelector("[role=alert]")?.textContent ?? null;

afterEach(() => document.body.replaceChildren());

test("без сохранённого ключа видны поле, кнопка и пояснение", () => {
  const { view } = show();
  const input = view.querySelector("input")!;
  expect(input.type).toBe("password");
  expect(input.labels?.[0]?.textContent).toBe("Ключ API Zenkit");
  expect(view.textContent).toContain("Ключ хранится только в этом браузере и отправляется только в Zenkit");
  expect(hasButton(view, "Сохранить")).toBe(true);
  expect(hasButton(view, "Удалить ключ с этого устройства")).toBe(false);
  expect(hasLink(view, "Вернуться к отчёту")).toBe(false);
  expect(view.textContent).not.toContain("Ключ сохранён");
});

test("с сохранённым ключом поле пустое, видно «Ключ сохранён»", () => {
  const { view, navigate, onDelete } = show({ hasSavedKey: true });
  expect(view.querySelector("input")!.value).toBe("");
  expect(view.textContent).toContain("Ключ сохранён");

  clickLink(view, "Вернуться к отчёту");
  expect(navigate).toHaveBeenCalledWith({ view: "report", date: null });
  clickButton(view, "Удалить ключ с этого устройства");
  expect(onDelete).toHaveBeenCalledOnce();
});

test("сообщение, с которым открыт экран, видно сразу", () => {
  show({ message: "Zenkit не принял ключ" });
  expect(alertText()).toBe("Zenkit не принял ключ");
});

test("ошибка сохранения видна, после неё можно попробовать снова", async () => {
  const onSave = vi.fn(async () => "Введите ключ");
  const { view } = show({ onSave });
  submitKey(view, "");
  await vi.waitFor(() => expect(alertText()).toBe("Введите ключ"));
  expect(view.querySelector("button")!.disabled).toBe(false);
  submitKey(view, "key");
  expect(onSave).toHaveBeenLastCalledWith("key");
});

test("пока ключ проверяется, второй раз он не отправляется, прежняя ошибка скрыта", () => {
  const onSave = vi.fn(() => new Promise<null>(() => undefined));
  const { view } = show({ onSave, message: "Zenkit не принял ключ" });
  submitKey(view, "key");
  view.querySelector("form")!.dispatchEvent(new Event("submit", { cancelable: true }));
  expect(onSave).toHaveBeenCalledOnce();
  expect(view.querySelector("button")!.disabled).toBe(true);
  expect(alertText()).toBeNull();
});
