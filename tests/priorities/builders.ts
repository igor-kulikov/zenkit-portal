import type { ClosedTask, OpenTask } from "../../src/priorities/model";

/** Короткие заготовки для тестов очереди. */

export const open = (shortId: string, priority: number | null = null, fields: Partial<OpenTask> = {}): OpenTask => ({
  shortId,
  listId: 10,
  title: `Задача ${shortId}`,
  sortOrder: 0,
  priority,
  subtasks: [],
  ...fields,
});

export const closed = (shortId: string, priority: number, listId = 10): ClosedTask => ({ shortId, listId, priority });

export const ids = (tasks: readonly { readonly shortId: string }[]): string =>
  tasks.map(({ shortId }) => shortId).join(" ");
