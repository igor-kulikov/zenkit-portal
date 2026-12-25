import type { TaskList } from "./model";

const collator = new Intl.Collator("ru");

/** Порядок названий списков на всех экранах. */
export const compareNames = (a: string, b: string): number => collator.compare(a, b);

/** Списки по алфавиту, при равных названиях — по `id`. */
export function sortLists(lists: readonly TaskList[]): TaskList[] {
  return [...lists].sort((a, b) => compareNames(a.name, b.name) || a.id - b.id);
}
