const rules = new Intl.PluralRules("ru");

export const tasksText = (n: number): string => `${n} ${form(n, "задача", "задачи", "задач")}`;

export const subtasksText = (n: number): string => `${n} ${form(n, "подзадача", "подзадачи", "подзадач")}`;

function form(n: number, one: string, few: string, many: string): string {
  switch (rules.select(n)) {
    case "one":
      return one;
    case "few":
      return few;
    default:
      return many;
  }
}
