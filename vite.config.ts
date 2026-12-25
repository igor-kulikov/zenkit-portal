import { configDefaults, defineConfig } from "vitest/config";

// Правила отчёта зависят от часового пояса, поэтому в тестах он фиксирован.
if (process.env.VITEST) {
  process.env.TZ = "Europe/Berlin";
}

export default defineConfig({
  base: "./",
  test: {
    environment: "jsdom",
    include: ["tests/**/*.test.ts"],
    exclude: [...configDefaults.exclude, "tests/live/**", "tests/build/**"],
  },
});
