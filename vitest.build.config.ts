import { defineConfig } from "vitest/config";

/** Проверка собранного портала: перед запуском нужен `vite build`. */
export default defineConfig({
  test: {
    environment: "node",
    include: ["tests/build/**/*.test.ts"],
  },
});
