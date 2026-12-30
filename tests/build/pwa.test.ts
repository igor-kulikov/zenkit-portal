import { existsSync, readdirSync, readFileSync } from "node:fs";
import { expect, test } from "vitest";

const read = (name: string) => readFileSync(`dist/${name}`, "utf8");

interface Icon {
  readonly src: string;
  readonly sizes: string;
  readonly type: string;
  readonly purpose?: string;
}

/** Ширина и высота из заголовка PNG. */
function pngSize(path: string): string {
  const bytes = readFileSync(path);
  return `${bytes.readUInt32BE(16)}x${bytes.readUInt32BE(20)}`;
}

test("страница ссылается на манифест с нужными полями", () => {
  expect(read("index.html")).toContain("<title>Zenkit Portal</title>");
  expect(read("index.html")).toContain('<link rel="manifest" href="./manifest.webmanifest">');

  expect(JSON.parse(read("manifest.webmanifest"))).toMatchObject({
    name: "Zenkit Portal",
    short_name: "Zenkit Portal",
    lang: "en",
    display: "standalone",
    start_url: "./",
    scope: "./",
  });
});

test("в манифесте есть иконки 192 и 512 точек и maskable, их размеры совпадают с файлами", () => {
  const { icons } = JSON.parse(read("manifest.webmanifest")) as { icons: Icon[] };

  expect(icons.map(({ sizes, purpose }) => [sizes, purpose ?? "any"])).toEqual([
    ["192x192", "any"],
    ["512x512", "any"],
    ["512x512", "maskable"],
  ]);
  for (const { src, sizes, type } of icons) {
    expect(type).toBe("image/png");
    expect(pngSize(`dist/${src}`)).toBe(sizes);
  }
});

test("service worker хранит все файлы, без которых портал не откроется без интернета", () => {
  const worker = read("sw.js");
  const files = ["index.html", ...readdirSync("dist/assets").map((name) => `assets/${name}`)];

  expect(files.length).toBeGreaterThanOrEqual(3);
  for (const file of files) {
    expect(worker).toContain(`"${file}"`);
  }
});

test("service worker обрабатывает только файлы портала и открытие страницы, но не запросы к Zenkit", () => {
  const worker = read("sw.js");

  expect(worker).not.toContain("zenkit.com");
  // Единственное правило сверх списка файлов отвечает на открытие страницы по любому адресу портала.
  expect(worker.match(/registerRoute\(/g)).toHaveLength(1);
  expect(worker).toMatch(/registerRoute\(new \w+\.NavigationRoute\(/);
});

test("новая версия не включается сама, пока портал открыт", () => {
  // skipWaiting вызывается только по сообщению страницы; когда его отправлять, решает src/updates.ts.
  const calls = read("sw.js").match(/.{0,60}skipWaiting\(\)/g) ?? [];
  expect(calls).toHaveLength(1);
  expect(calls[0]).toContain("SKIP_WAITING");
});

test("service worker регистрирует скрипт портала, а не отдельный файл плагина", () => {
  expect(existsSync("dist/registerSW.js")).toBe(false);
  const scripts = readdirSync("dist/assets").filter((name) => name.endsWith(".js"));
  expect(scripts.some((name) => read(`assets/${name}`).includes("./sw.js"))).toBe(true);
});
