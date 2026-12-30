const SVG = "http://www.w3.org/2000/svg";

/** Контуры на поле 24 × 24. */
const paths = {
  expand: "M9 6l6 6-6 6",
  remove: "M6 6l12 12M18 6 6 18",
  folder: "M3 7a2 2 0 0 1 2-2h4l2 2h8a2 2 0 0 1 2 2v8a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2z",
  list: "M4 6l1.5 1.5L8 4.5M4 12.5L5.5 14 8 11M4 19l1.5 1.5L8 17.5M12 6h8M12 12.5h8M12 19h8",
  handle: "M5 8h14M5 12h14M5 16h14",
} as const;

export type IconName = keyof typeof paths;

/** Значок без подписи: для программ чтения с экрана действие называет сама кнопка. */
export function icon(name: IconName): SVGSVGElement {
  const svg = document.createElementNS(SVG, "svg");
  svg.setAttribute("viewBox", "0 0 24 24");
  svg.setAttribute("class", "icon");
  svg.setAttribute("aria-hidden", "true");
  const path = document.createElementNS(SVG, "path");
  path.setAttribute("d", paths[name]);
  svg.append(path);
  return svg;
}
