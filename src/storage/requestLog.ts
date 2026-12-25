import type { RequestLog } from "../zenkit/scheduler";

const STORAGE_NAME = "zenkit-portal.request-times";

/**
 * Хранит время последних запросов в `localStorage`, чтобы лимит Zenkit соблюдался и после перезагрузки
 * страницы, и в нескольких вкладках сразу. Ни адресов запросов, ни данных о задачах здесь нет.
 */
export function createRequestLog(): RequestLog {
  /** Время запросов, если браузер отказался его записать, например из-за нехватки места. */
  let unsaved: readonly number[] | null = null;
  return {
    read() {
      if (unsaved !== null) {
        return unsaved;
      }
      try {
        const times: unknown = JSON.parse(localStorage.getItem(STORAGE_NAME) ?? "[]");
        return Array.isArray(times) ? times.filter((time) => typeof time === "number") : [];
      } catch {
        return [];
      }
    },
    write(times) {
      try {
        localStorage.setItem(STORAGE_NAME, JSON.stringify(times));
        unsaved = null;
      } catch {
        unsaved = times;
      }
    },
  };
}
