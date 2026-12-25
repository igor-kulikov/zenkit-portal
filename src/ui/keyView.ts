import { alertBox, el, button, screenLink } from "./dom";
import type { Navigate } from "./dom";

export interface KeyViewOptions {
  readonly hasSavedKey: boolean;
  /** Почему открыт экран, например «Zenkit не принял ключ». */
  readonly message: string | null;
  /**
   * Проверяет и сохраняет ключ. Возвращает текст ошибки или `null`, если ключ сохранён:
   * тогда экран уже заменён другим.
   */
  readonly onSave: (key: string) => Promise<string | null>;
  readonly onDelete: () => void;
  readonly navigate: Navigate;
}

export function keyView({ hasSavedKey, message, onSave, onDelete, navigate }: KeyViewOptions): HTMLElement {
  const input = el("input", {
    type: "password",
    id: "api-key",
    autocomplete: "off",
    spellcheck: false,
  });
  const save = el("button", { type: "submit" }, "Сохранить");
  const problem = el("div");
  const showProblem = (text: string | null) => problem.replaceChildren(...(text === null ? [] : [alertBox(text)]));
  showProblem(message);

  const form = el(
    "form",
    { className: "key-form" },
    el("label", { htmlFor: input.id }, "Ключ API Zenkit"),
    input,
    save,
  );
  form.addEventListener("submit", (event) => {
    event.preventDefault();
    if (save.disabled) {
      return;
    }
    save.disabled = true;
    showProblem(null);
    void onSave(input.value)
      .then(showProblem)
      .finally(() => (save.disabled = false));
  });

  return el(
    "section",
    { className: "screen" },
    el("h1", {}, "Ключ Zenkit"),
    problem,
    hasSavedKey ? el("p", { className: "saved" }, "Ключ сохранён") : null,
    form,
    el("p", { className: "note" }, "Ключ хранится только в этом браузере и отправляется только в Zenkit"),
    hasSavedKey
      ? el(
          "div",
          { className: "actions" },
          screenLink("Вернуться к отчёту", { view: "report", date: null }, navigate),
          button("Удалить ключ с этого устройства", onDelete),
        )
      : null,
  );
}
