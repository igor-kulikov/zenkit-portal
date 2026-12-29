import { beforeEach, expect, test, vi } from "vitest";
import { createTabs } from "../../src/ui/tabs";
import { clickLink } from "./screen";

const navigate = vi.fn();
const tabs = createTabs(navigate);
const links = () => [...tabs.element.querySelectorAll("a")];

beforeEach(() => {
  vi.clearAllMocks();
  document.body.replaceChildren(tabs.element);
});

test("две вкладки внутри nav с подписью, открытая отмечена", () => {
  tabs.show("report", { view: "report", date: null });
  expect(tabs.element.tagName).toBe("NAV");
  expect(tabs.element.ariaLabel).toBe("Разделы портала");
  expect(links().map((link) => [link.textContent, link.getAttribute("href"), link.getAttribute("aria-current")])).toEqual([
    ["Закрытые задачи", "./", "page"],
    ["Приоритизация", "./?view=priorities", null],
  ]);
  tabs.show("priorities", { view: "report", date: "2026-12-24" });
  expect(links().map((link) => [link.getAttribute("href"), link.getAttribute("aria-current")])).toEqual([
    ["./?date=2026-12-24", null],
    ["./?view=priorities", "page"],
  ]);
});

test("вкладка открывает экран и сохраняет фокус", () => {
  tabs.show("report", { view: "report", date: "2026-12-24" });
  clickLink(tabs.element, "Приоритизация");
  expect(navigate).toHaveBeenLastCalledWith({ view: "priorities" });
  links()[1]!.focus();
  tabs.show("priorities", { view: "report", date: "2026-12-24" });
  expect(document.activeElement).toBe(links()[1]);
  clickLink(tabs.element, "Закрытые задачи");
  expect(navigate).toHaveBeenLastCalledWith({ view: "report", date: "2026-12-24" });
});
