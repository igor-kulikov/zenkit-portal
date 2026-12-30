const SVG = "http://www.w3.org/2000/svg";

/** Контуры на поле 24 × 24. */
const paths = {
  expand: "M9 6l6 6-6 6",
  remove: "M6 6l12 12M18 6 6 18",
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
