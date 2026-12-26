import { ZenkitError } from "./errors";

/** `screen` — запросы отчёта за недавний день, `history` — загрузка всей истории или отчёта за давнюю дату. */
export type Priority = "screen" | "history";

/** Когда отправлены последние запросы, в миллисекундах UTC. */
export interface RequestLog {
  read(): readonly number[];
  write(times: readonly number[]): void;
}

export interface Scheduler {
  /** Выполняет `action`, когда до него дойдёт очередь. Если `signal` прерван раньше, `action` не вызывается. */
  run<T>(action: () => Promise<T>, priority: Priority, signal?: AbortSignal): Promise<T>;
}

const MAX_PARALLEL = 6;

/**
 * Zenkit принимает около 250 запросов в минуту и считает в них проверочные запросы браузера (CORS),
 * то есть каждый запрос портала — за два. Отказ на проверочный запрос скрипт не отличит от обрыва связи,
 * поэтому портал не доводит до отказа, а ждёт сам. Запросы истории занимают не весь лимит, чтобы отчёт,
 * открытый во время её загрузки, не ждал следующей минуты.
 */
const MAX_PER_PERIOD: Readonly<Record<Priority, number>> = { screen: 120, history: 90 };

/** Минута и секунда запаса на задержку сети. */
const PERIOD_MS = 61_000;

/** Очередь запросов к Zenkit, одна на весь портал. */
export function createScheduler(log: RequestLog = memoryLog()): Scheduler {
  const queues: Readonly<Record<Priority, (() => void)[]>> = { screen: [], history: [] };
  let running = 0;
  let timer: ReturnType<typeof setTimeout> | undefined;

  function startNext(): void {
    clearTimeout(timer);
    while (running < MAX_PARALLEL) {
      const priority: Priority = queues.screen.length > 0 ? "screen" : "history";
      const next = queues[priority][0];
      if (next === undefined) {
        return;
      }
      const now = Date.now();
      // Время из будущего остаётся, если часы перевели назад.
      const sent = log.read().filter((time) => time <= now && now - time < PERIOD_MS);
      sent.sort((a, b) => a - b);
      const extra = sent[sent.length - MAX_PER_PERIOD[priority]];
      if (extra !== undefined) {
        timer = setTimeout(startNext, extra + PERIOD_MS - now);
        return;
      }
      log.write([...sent, now]);
      running++;
      queues[priority].shift();
      next();
    }
  }

  return {
    run: (action, priority, signal) =>
      new Promise((resolve, reject) => {
        const queue = queues[priority];
        const start = () => {
          signal?.removeEventListener("abort", cancel);
          void action()
            .then(resolve, reject)
            .finally(() => {
              running--;
              startNext();
            });
        };
        const cancel = () => {
          const index = queue.indexOf(start);
          if (index >= 0) {
            queue.splice(index, 1);
          }
          reject(new ZenkitError("unavailable", "Запрос отменён"));
        };
        if (signal?.aborted) {
          cancel();
          return;
        }
        signal?.addEventListener("abort", cancel, { once: true });
        queue.push(start);
        startNext();
      }),
  };
}

function memoryLog(): RequestLog {
  let times: readonly number[] = [];
  return {
    read: () => times,
    write: (value) => {
      times = value;
    },
  };
}
