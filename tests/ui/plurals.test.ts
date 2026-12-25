import { expect, test } from "vitest";
import { subtasksText, tasksText } from "../../src/ui/plurals";

test.each([
  [0, "0 задач", "0 подзадач"],
  [1, "1 задача", "1 подзадача"],
  [2, "2 задачи", "2 подзадачи"],
  [5, "5 задач", "5 подзадач"],
  [11, "11 задач", "11 подзадач"],
  [12, "12 задач", "12 подзадач"],
  [21, "21 задача", "21 подзадача"],
  [84, "84 задачи", "84 подзадачи"],
  [111, "111 задач", "111 подзадач"],
  [531, "531 задача", "531 подзадача"],
])("%i", (n, tasks, subtasks) => {
  expect(tasksText(n)).toBe(tasks);
  expect(subtasksText(n)).toBe(subtasks);
});
