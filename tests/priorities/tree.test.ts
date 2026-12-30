import { describe, expect, test } from "vitest";
import type { OpenTask, TodoFolder, TodoList } from "../../src/priorities/model";
import { buildTree, folderPath } from "../../src/priorities/tree";
import type { FolderNode } from "../../src/priorities/tree";
import { open } from "./builders";

const list = (id: number, sortOrder: number | null = id, name = `Список ${id}`): TodoList => ({
  id,
  shortId: `l${id}`,
  name,
  folderId: 0,
  sortOrder,
});
const folder = (id: number, name: string, fields: Partial<TodoFolder> = {}): TodoFolder => ({
  id,
  name,
  parentId: null,
  isFolder: true,
  sortOrder: null,
  lists: [],
  ...fields,
});

/** Дерево построчно: `# папка (количество)`, `список (количество): задачи`; вложенность — отступом. */
function lines(nodes: readonly FolderNode[], indent = ""): string[] {
  return nodes.flatMap((node) => [
    `${indent}# ${node.name} (${node.count})`,
    ...lines(node.folders, `${indent}  `),
    ...node.lists.map(
      ({ list: { name }, tasks }) => `${indent}  ${name}: ${tasks.map(({ shortId }) => shortId).join(" ")}`.trimEnd(),
    ),
  ]);
}

const tree = (folders: TodoFolder[], folderOrder: number[] | null = null, tasks: OpenTask[] = []) =>
  lines(buildTree({ folders, folderOrder, tasks }));

describe("порядок", () => {
  test("вложенные папки перед списками; и те и другие по sortOrder, затем по id, без номера — в конце", () => {
    expect(
      tree([
        folder(1, "Дом", { lists: [list(12, null), list(11, 5), list(14, 1), list(13, 1)] }),
        folder(5, "В", { parentId: 1, sortOrder: null }),
        folder(4, "Б", { parentId: 1, sortOrder: 2 }),
        folder(3, "А", { parentId: 1, sortOrder: 2 }),
        folder(2, "Я", { parentId: 1, sortOrder: 1 }),
      ]),
    ).toEqual([
      "# Дом (0)",
      "  # Я (0)",
      "  # А (0)",
      "  # Б (0)",
      "  # В (0)",
      "  Список 13:",
      "  Список 14:",
      "  Список 11:",
      "  Список 12:",
    ]);
  });

  const top = [
    folder(1, "яблоки", { sortOrder: 1 }),
    folder(2, "Аренда", { sortOrder: 3 }),
    folder(3, "быт", { sortOrder: 2 }),
    folder(5, "Быт", { sortOrder: 0 }),
    folder(4, "быт", { sortOrder: 0 }),
  ];
  const names = (folderOrder: number[] | null) => buildTree({ folders: top, folderOrder, tasks: [] }).map(({ id }) => id);

  test("верхний уровень — личный порядок, затем остальные по названию", () => {
    expect(names([5, 1, 99])).toEqual([5, 1, 2, 3, 4]);
  });

  test("без личного порядка — по названию, затем по id; sortOrder не действует", () => {
    expect(names(null)).toEqual([2, 3, 4, 5, 1]);
  });

  test("без личного порядка латиница идёт раньше кириллицы, как в Zenkit To Do", () => {
    expect(tree([folder(1, "Аренда"), folder(2, "Work"), folder(3, "books")])).toEqual([
      "# books (0)",
      "# Work (0)",
      "# Аренда (0)",
    ]);
  });

  test("задачи в списке — по sortOrder", () => {
    const tasks = [open("c", null, { sortOrder: 2 }), open("a", null, { sortOrder: -3.5 }), open("b", null)];
    expect(tree([folder(1, "Дом", { lists: [list(10)] })], null, tasks)).toEqual(["# Дом (3)", "  Список 10: a b c"]);
  });
});

test("в дереве только задачи без приоритета, количество считается вместе с вложенными", () => {
  const folders = [
    folder(1, "Дом", { lists: [list(10)] }),
    folder(2, "Дача", { parentId: 1, lists: [list(20)] }),
    folder(3, "Сад", { parentId: 2, lists: [list(30)] }),
  ];
  const tasks = [
    open("a"),
    open("queued", 1000),
    open("zero", 0),
    open("b", null, { listId: 20 }),
    open("c", null, { listId: 30 }),
    open("d", null, { listId: 30 }),
  ];
  expect(tree(folders, null, tasks)).toEqual([
    "# Дом (4)",
    "  # Дача (3)",
    "    # Сад (2)",
    "      Список 30: c d",
    "    Список 20: b",
    "  Список 10: a",
  ]);
});

test("папка с недоступным родителем стоит на верхнем уровне и подчиняется его порядку", () => {
  const folders = [folder(1, "Дом"), folder(2, "Аренда", { parentId: 77 })];
  expect(tree(folders)).toEqual(["# Аренда (0)", "# Дом (0)"]);
  expect(tree(folders, [1, 2])).toEqual(["# Дом (0)", "# Аренда (0)"]);
});

test("папки, вложенные по кругу, показаны один раз вместе с задачами", () => {
  const folders = [
    folder(1, "Б", { parentId: 2, lists: [list(10)] }),
    folder(2, "А", { parentId: 1 }),
    folder(3, "В", { parentId: 3 }),
  ];
  expect(tree(folders, null, [open("a")])).toEqual(["# А (1)", "  # Б (1)", "    Список 10: a", "# В (0)"]);
});

test("пустые папка и список показаны, контейнер другого вида — только если в нём есть списки", () => {
  const other = { isFolder: false };
  expect(
    tree([
      folder(1, "Пустая"),
      folder(2, "С пустым списком", { lists: [list(10)] }),
      folder(3, "Чужой пустой", other),
      folder(4, "Чужой с папкой", other),
      folder(5, "Вложенная", { parentId: 4 }),
      folder(6, "Чужой со списком", other),
      folder(7, "Глубокая", { parentId: 6, lists: [list(20)] }),
    ]),
  ).toEqual([
    "# Пустая (0)",
    "# С пустым списком (0)",
    "  Список 10:",
    "# Чужой со списком (0)",
    "  # Глубокая (0)",
    "    Список 20:",
  ]);
});

describe("folderPath", () => {
  const path = (folders: TodoFolder[], folderId: number) =>
    folderPath(new Map(folders.map((item) => [item.id, item])), { ...list(10), folderId });

  test("папки сверху вниз; недоступный родитель пропущен", () => {
    const folders = [folder(3, "Сад", { parentId: 2 }), folder(1, "Дом", { parentId: 77 }), folder(2, "Дача", { parentId: 1 })];
    expect(path(folders, 3)).toEqual(["Дом", "Дача", "Сад"]);
    expect(path(folders, 1)).toEqual(["Дом"]);
    expect(path(folders, 77)).toEqual([]);
  });

  test("папки, вложенные по кругу, не приводят к зависанию", () => {
    expect(path([folder(1, "А", { parentId: 2 }), folder(2, "Б", { parentId: 1 })], 1)).toEqual(["Б", "А"]);
  });
});
