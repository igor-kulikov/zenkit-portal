/**
 * Границы дня `ГГГГ-ММ-ДД` в часовом поясе устройства, в миллисекундах UTC.
 * `start` входит в день, `end` — это начало следующего дня.
 */
export function dayBounds(date: string): { start: number; end: number } {
  const [year = NaN, month = NaN, day = NaN] = date.split("-").map(Number);
  return { start: localMidnight(year, month, day), end: localMidnight(year, month, day + 1) };
}

/** Возвращает ту же строку или `null`, если формат не `ГГГГ-ММ-ДД` или такой даты нет. */
export function parseDate(text: string): string | null {
  if (!/^\d{4}-\d{2}-\d{2}$/.test(text)) {
    return null;
  }
  const time = Date.parse(`${text}T00:00:00Z`);
  // Несуществующий день, например 30 февраля, часть браузеров превращает в день следующего месяца.
  return !Number.isNaN(time) && new Date(time).toISOString().startsWith(text) ? text : null;
}

/** Дата `ГГГГ-ММ-ДД`, отстоящая от `date` на `days` дней. Считается в UTC, где в сутках всегда 24 часа. */
export function shiftDate(date: string, days: number): string {
  const time = new Date(`${date}T00:00:00Z`);
  time.setUTCDate(time.getUTCDate() + days);
  return time.toISOString().slice(0, 10);
}

function localMidnight(year: number, month: number, day: number): number {
  const date = new Date(2000, 0, 1);
  // `new Date(year, …)` понимает годы 0–99 как 1900–1999, а `setFullYear` — буквально.
  date.setFullYear(year, month - 1, day);
  return date.getTime();
}
