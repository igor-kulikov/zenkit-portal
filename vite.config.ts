import { configDefaults, defineConfig } from "vitest/config";
import { cspPlugin } from "./build/cspPlugin.ts";
import { pwaPlugin } from "./build/pwaPlugin.ts";

// Правила отчёта зависят от часового пояса, поэтому в тестах он фиксирован.
if (process.env.VITEST) {
  process.env.TZ = "Europe/Berlin";
}

export default defineConfig({
  base: "./",
  plugins: [cspPlugin(), pwaPlugin()],
  test: {
    environment: "jsdom",
    include: ["tests/**/*.test.ts"],
    exclude: [...configDefaults.exclude, "tests/live/**", "tests/build/**"],
  },
});
