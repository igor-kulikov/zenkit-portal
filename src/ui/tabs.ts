import { el, screenLink } from "./dom";
import type { Navigate } from "./dom";
import type { ScreenRoute } from "./route";

export type Tab = "report" | "priorities";

export interface Tabs {
  readonly element: HTMLElement;
  /** `report` — отчёт, к которому возвращает первая вкладка. */
  show(active: Tab, report: ScreenRoute): void;
}

export function createTabs(navigate: Navigate): Tabs {
  const element = el("nav", { className: "tabs", ariaLabel: "Portal sections" });
  return {
    element,
    show(active, report) {
      const focused = [...element.children].indexOf(document.activeElement!);
      const links: Record<Tab, HTMLAnchorElement> = {
        report: screenLink("Completed tasks", report, navigate),
        priorities: screenLink("Cross-List Priorities", { view: "priorities" }, navigate),
      };
      links[active].setAttribute("aria-current", "page");
      element.replaceChildren(links.report, links.priorities);
      (element.children[focused] as HTMLElement | undefined)?.focus();
    },
  };
}
