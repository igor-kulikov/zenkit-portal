import type { RequestLog } from "../zenkit/scheduler";

const STORAGE_NAME = "zenkit-portal.request-times";

/**
 * Хранит время последних запросов в `localStorage`, чтобы лимит Zenkit соблюдался и после перезагрузки
 * страницы, и в нескольких вкладках сразу. Ни адресов запросов, ни данных о задачах здесь нет.
 */
export const requestLog: RequestLog = {
  read() {
    try {
      const times: unknown = JSON.parse(localStorage.getItem(STORAGE_NAME) ?? "[]");
      return Array.isArray(times) ? times.filter((time) => typeof time === "number") : [];
    } catch {
      return [];
    }
  },
  write: (times) => localStorage.setItem(STORAGE_NAME, JSON.stringify(times)),
};
