const SVG = "http://www.w3.org/2000/svg";

/** Контуры на поле 24 × 24. */
const paths = {
  top: "M5 4h14M12 20V8m-5 5 5-5 5 5",
  up: "M12 19V5m-6 6 6-6 6 6",
  down: "M12 5v14m-6-6 6 6 6-6",
  bottom: "M5 20h14M12 4v12m-5-5 5 5 5-5",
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
