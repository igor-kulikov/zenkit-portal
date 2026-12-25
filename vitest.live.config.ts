import { defineConfig } from "vitest/config";

/** Проверка на настоящих данных: `npm run check:live`. Запросы идут в Zenkit только на чтение. */
export default defineConfig({
  test: {
    environment: "node",
    include: ["tests/live/**/*.test.ts"],
    // Вся история не укладывается в минутный лимит запросов Zenkit, и клиент ждёт следующей минуты.
    testTimeout: 180_000,
    // Проверка печатает числа, которые нужны и при успехе.
    reporters: ["default"],
    silent: false,
    // Время загрузки измеряется, поэтому проверки не должны мешать друг другу.
    fileParallelism: false,
  },
});
