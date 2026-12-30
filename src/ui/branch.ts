import { button, el, syncChildren } from "./dom";
import { icon } from "./icons";
import type { IconName } from "./icons";

export type Branch = ReturnType<typeof createBranch>;

/** Папка или список: раскрывается, если внутри что-то есть. Нажатие на ссылку в `name` строку не раскрывает. */
export function createBranch<Name extends HTMLElement>(
  kind: IconName & ("folder" | "list"),
  name: Name,
  open: boolean,
) {
  const mark = icon(kind);
  name.classList.add("branch-name");
  const count = el("span", { className: "count" });
  const children = el("ul");
  const summary = el("summary");
  const details = el("details", { open }, summary, children);
  const plain = el("div", { className: "branch" });
  const element = el("li", { className: `${kind}-branch` });
  return {
    element,
    name,
    setOpen(value: boolean) {
      details.open = value;
    },
    /** Вызывает `listener`, когда строку раскрыли или свернули. */
    onToggle(listener: (open: boolean) => void) {
      details.addEventListener("toggle", () => listener(details.open));
    },
    /** `total` — количество задач; `null`, если его не нужно показывать. */
    update(text: string, total: number | null, items: readonly HTMLElement[]) {
      const line = items.length > 0 ? summary : plain;
      name.textContent = text;
      count.textContent = String(total);
      syncChildren(line, total === null ? [mark, name] : [mark, name, count]);
      syncChildren(children, items);
      element.classList.toggle("muted", total === 0);
      syncChildren(element, [items.length > 0 ? details : plain]);
    },
  };
}

/** Кнопки над деревом. Действуют только на папки и списки, подзадачи не меняют. */
export function treeActions(branches: () => Iterable<Pick<Branch, "setOpen">>): HTMLElement {
  const setAllOpen = (open: boolean) => {
    for (const branch of branches()) {
      branch.setOpen(open);
    }
  };
  return el(
    "div",
    { className: "tree-actions" },
    button("Collapse All", () => setAllOpen(false)),
    button("Expand All", () => setAllOpen(true)),
  );
}
