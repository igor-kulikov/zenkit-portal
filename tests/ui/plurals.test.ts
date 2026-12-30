import { expect, test } from "vitest";
import { subtasksText, tasksText } from "../../src/ui/plurals";

test.each([
  [0, "0 tasks", "0 subtasks"],
  [1, "1 task", "1 subtask"],
  [5, "5 tasks", "5 subtasks"],
  [21, "21 tasks", "21 subtasks"],
])("%i", (n, tasks, subtasks) => {
  expect(tasksText(n)).toBe(tasks);
  expect(subtasksText(n)).toBe(subtasks);
});
