import { readFileSync } from "node:fs";
import { expect, test } from "vitest";

const html = readFileSync(new URL("../../dist/index.html", import.meta.url), "utf8");

test("пути к файлам в dist/index.html относительные", () => {
  const paths = [...html.matchAll(/\s(?:src|href)="([^"]*)"/g)].map((match) => match[1]);

  expect(paths.length).toBeGreaterThanOrEqual(2);
  for (const path of paths) {
    expect(path).toMatch(/^\.\//);
  }
});
