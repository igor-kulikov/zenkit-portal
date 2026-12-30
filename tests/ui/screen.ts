/** Поиск элементов на экране так, как их находит пользователь: по видимому тексту. */

export function byText<E extends HTMLElement>(root: ParentNode, selector: string, text: string): E | null {
  return [...root.querySelectorAll<E>(selector)].find((element) => element.textContent === text) ?? null;
}

function click(root: ParentNode, selector: string, text: string): void {
  const element = byText<HTMLElement>(root, selector, text);
  if (element === null) {
    throw new Error(`На экране нет «${text}»`);
  }
  element.click();
}

export const isDisabled = (root: ParentNode, text: string): boolean | undefined =>
  byText<HTMLButtonElement>(root, "button", text)?.disabled;
export const clickButton =(root: ParentNode, text: string): void => click(root, "button", text);
export const clickLink = (root: ParentNode, text: string): void => click(root, "a", text);
export const hasButton = (root: ParentNode, text: string): boolean => byText(root, "button", text) !== null;
export const hasLink = (root: ParentNode, text: string): boolean => byText(root, "a", text) !== null;

/** Ссылки на задачи в дереве закрытого: текст и адрес. */
export const taskLinks = (root: ParentNode): [string, string][] =>
  [...root.querySelectorAll<HTMLAnchorElement>(".completed a.title")].map((link) => [link.textContent ?? "", link.href]);

/** Дерево закрытого построчно: `[папка]`, `# список`, `задача`, `- подзадача`; приглушённые задачи в скобках. */
export function outline(root: ParentNode): string[] {
  const line = (item: Element) => [...item.children].map((part) => part.textContent).join(" ");
  return [...root.querySelectorAll(".completed .branch-name, .completed .item")].map((node) => {
    if (node.classList.contains("branch-name")) {
      return node.closest("li")!.classList.contains("folder-branch") ? `[${node.textContent}]` : `# ${node.textContent}`;
    }
    const text = node.classList.contains("heading-only") ? `(${line(node)})` : line(node);
    return node.closest(".subtasks") === null ? text : `- ${text}`;
  });
}

const pointer = (type: string, target: EventTarget, y: number) =>
  target.dispatchEvent(new PointerEvent(type, { bubbles: true, pointerId: 1, isPrimary: true, clientX: 10, clientY: y }));

/** Перетаскивает задачу за ручку на место с номером `place`, считая с 1. В jsdom нет размеров, поэтому они заданы. */
export function dragTask(root: ParentNode, title: string, place: number): void {
  const ROW = 40;
  const row = byText(root, ".title", title)!.closest("li")!;
  const queue = [...root.querySelectorAll<HTMLElement>(".queue-row")];
  root.querySelector(".queue-column")!.getBoundingClientRect = () => new DOMRect(0, 0, 200, 4000);
  queue.forEach((item, index) => (item.getBoundingClientRect = () => new DOMRect(0, index * ROW, 200, ROW)));
  const previous = queue.filter((item) => item !== row)[place - 2];
  const y = previous === undefined ? 1 : previous.getBoundingClientRect().bottom - 1;
  pointer("pointerdown", row.querySelector(".handle")!, 0);
  pointer("pointermove", document, y);
  pointer("pointerup", document, y);
}

export function submitKey(root: ParentNode, key: string): void {
  root.querySelector<HTMLInputElement>("input[type=password]")!.value = key;
  clickButton(root, "Save");
}
