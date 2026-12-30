import { alertBox, el, button, screenLink } from "./dom";
import type { Navigate } from "./dom";

export interface KeyViewOptions {
  readonly hasSavedKey: boolean;
  /** Почему открыт экран, например «Zenkit did not accept the key». */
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
  const save = el("button", { type: "submit" }, "Save");
  const problem = el("div");
  const showProblem = (text: string | null) => problem.replaceChildren(...(text === null ? [] : [alertBox(text)]));
  showProblem(message);

  const form = el(
    "form",
    { className: "key-form" },
    el("label", { htmlFor: input.id }, "Zenkit API key"),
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
    el("h1", {}, "Zenkit key"),
    problem,
    hasSavedKey ? el("p", { className: "saved" }, "Key saved") : null,
    form,
    el("p", { className: "note" }, "The key is stored only in this browser and sent only to Zenkit"),
    hasSavedKey
      ? el(
          "div",
          { className: "actions" },
          screenLink("Back to report", { view: "report", date: null }, navigate),
          button("Delete key from this device", onDelete),
        )
      : null,
  );
}
