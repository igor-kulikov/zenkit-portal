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

/** Ссылки внутри списков экрана: текст и адрес. */
export const taskLinks = (root: ParentNode): [string, string][] =>
  [...root.querySelectorAll<HTMLAnchorElement>(".list a")].map((link) => [link.textContent ?? "", link.href]);

/** Списки экрана построчно: `# список`, `задача`, `- подзадача`; приглушённые задачи в скобках. */
export function outline(root: ParentNode): string[] {
  const line = (item: Element) => [...item.children].map((part) => part.textContent).join(" ");
  return [...root.querySelectorAll(".list h2, .list .item")].map((node) => {
    if (node.tagName === "H2") {
      return `# ${node.textContent}`;
    }
    const text = node.classList.contains("heading-only") ? `(${line(node)})` : line(node);
    return node.closest(".subtasks") === null ? text : `- ${text}`;
  });
}

export function submitKey(root: ParentNode, key: string): void {
  root.querySelector<HTMLInputElement>("input[type=password]")!.value = key;
  clickButton(root, "Сохранить");
}
