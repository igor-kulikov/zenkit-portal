import { dayBounds } from "../report/dayBounds";

/**
 * Форматы создаются при каждом вызове: готовый объект запоминает часовой пояс, а пояс телефона
 * может смениться, пока портал открыт.
 */
const format = (options: Intl.DateTimeFormatOptions) => new Intl.DateTimeFormat("ru", options);

/** Дата `ГГГГ-ММ-ДД` в часовом поясе устройства. */
export function dateOf(time: number): string {
  const date = new Date(time);
  const pad = (value: number, length: number) => String(value).padStart(length, "0");
  return `${pad(date.getFullYear(), 4)}-${pad(date.getMonth() + 1, 2)}-${pad(date.getDate(), 2)}`;
}

/** Например, «24 декабря 2026, четверг». */
export function dayText(date: string): string {
  const start = dayBounds(date).start;
  const parts = format({ day: "numeric", month: "long", year: "numeric" }).formatToParts(start);
  const part = (type: Intl.DateTimeFormatPartTypes) => parts.find((item) => item.type === type)?.value ?? "";
  return `${part("day")} ${part("month")} ${part("year")}, ${format({ weekday: "long" }).format(start)}`;
}

/** Местное время `ЧЧ:ММ`. */
export const timeText = (time: number): string =>
  format({ hour: "2-digit", minute: "2-digit", hourCycle: "h23" }).format(time);
