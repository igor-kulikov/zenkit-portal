// @vitest-environment jsdom
import { readFileSync } from "node:fs";
import { expect, test } from "vitest";

const page = new DOMParser().parseFromString(readFileSync("dist/index.html", "utf8"), "text/html");

test("в собранной странице одна политика CSP с точным значением", () => {
  const metas = page.querySelectorAll('meta[http-equiv="Content-Security-Policy"]');
  expect(metas).toHaveLength(1);
  expect(metas[0]?.getAttribute("content")).toBe(
    "default-src 'self'; connect-src 'self' https://base.zenkit.com; object-src 'none'; base-uri 'none'; form-action 'none'",
  );
});

test("политика стоит раньше скриптов и стилей", () => {
  const first = page.querySelector("meta[http-equiv], script, link, style");
  expect(first?.getAttribute("http-equiv")).toBe("Content-Security-Policy");
});

test("в странице нет того, что политика запретит: встроенных скриптов и стилей", () => {
  expect(page.querySelectorAll("script:not([src]), style, [style]")).toHaveLength(0);
});
