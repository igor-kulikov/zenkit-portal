import type { PriorityState, SaveFailure } from "../loading/priorityStore";
import type { Move, OpenTask, PrioritySnapshot, TodoFolder, TodoList } from "../priorities/model";
import { buildTree, folderPath } from "../priorities/tree";
import type { FolderNode, ListNode } from "../priorities/tree";
import { timeText } from "./dates";
import { alertBox, button, el, listUrl, loadingBox, nameList, screenLink, syncChildren, taskLink } from "./dom";
import type { Navigate } from "./dom";
import { createDrag } from "./drag";
import { errorText, saveErrorText } from "./errorText";
import { icon } from "./icons";
import type { IconName } from "./icons";
import { tasksText } from "./plurals";

export interface PrioritiesViewOptions {
  readonly navigate: Navigate;
  readonly onMove: (move: Move) => void;
  /** Загрузить данные заново. */
  readonly onRefresh: () => void;
  /** Убрать сообщение о сбое сохранения. */
  readonly onDismiss: () => void;
}

export interface PrioritiesView {
  readonly element: HTMLElement;
  /** Пока задачу тянут, экран не меняется: последнее состояние показывается после жеста. */
  render(state: PriorityState): void;
}

/** Сколько ждать загрузку, прежде чем объяснить, почему она долгая. */
const SLOW_LOADING_MS = 15_000;

const savingTexts: Readonly<Record<PriorityState["saving"], string>> = {
  unchanged: "",
  saving: "Saving…",
  saved: "Order saved",
};

/** Экран создаётся один раз и обновляется через `render`: строки сохраняют фокус. */
export function createPrioritiesView(options: PrioritiesViewOptions): PrioritiesView {
  const { navigate, onMove, onRefresh, onDismiss } = options;

  /** Показанная очередь: от неё считаются все перемещения. */
  let queue: readonly OpenTask[] = [];
  let lists: ReadonlyMap<number, TodoList> = new Map();
  let folders: ReadonlyMap<number, TodoFolder> = new Map();
  let disabled = false;
  let deferred: PriorityState | null = null;
  /** Задачи с раскрытыми подзадачами. Общие для очереди и дерева: задача остаётся раскрытой после перемещения. */
  const expanded = new Set<string>();

  const title = el("h1", {}, "Task priorities");
  const time = el("span");
  const refreshButton = button("Refresh", onRefresh);
  const saving = el("p", { className: "saving", ariaLive: "polite" });
  const status = el(
    "div",
    { className: "data-status" },
    el("div", { className: "data-time" }, time, refreshButton),
    saving,
  );
  const notices = el("div", { className: "notices" });
  // Сюда переходит фокус, когда убрана последняя задача.
  const queueTitle = el("h2", { tabIndex: -1 });
  const queueContent = el("div");
  const queueList = el("ol", { className: "queue" });
  const queueHint = el(
    "p",
    { className: "note" },
    "The queue is empty. Drag your most important task here",
  );
  const queueColumn = el("section", { className: "column queue-column" }, queueTitle, queueContent);
  const treeTitle = el("h2");
  const treeContent = el("div");
  const treeList = el("ul", { className: "tree" });
  const treeEmpty = el("p", { className: "note" }, "All open tasks are already in the queue");
  const treeActions = el(
    "div",
    { className: "tree-actions" },
    button("Collapse All", () => setAllOpen(false)),
    button("Expand All", () => setAllOpen(true)),
  );
  const treeColumn = el("section", { className: "column tree-column" }, treeTitle, treeContent);
  const columns = el("div", { className: "columns" }, queueColumn, treeColumn);
  const empty = el("p", { className: "empty" });
  const toast = el("div", { className: "toast" });
  const links = el(
    "nav",
    { className: "links" },
    screenLink("Zenkit key", { view: "settings" }, navigate),
  );
  const element = el("section", { className: "screen priorities" });

  const drag = createDrag({
    area: queueColumn,
    rows: () => queue.map(({ shortId }) => ({ shortId, element: queueRows.take(shortId).element })),
    onDrop: (task, after) => onMove({ kind: "place", task, after }),
    onEnd() {
      if (deferred !== null) {
        render(deferred);
      }
    },
  });

  const loading = createLoadingNotice();
  const loadError = memo((reason: NonNullable<PriorityState["loadError"]>) =>
    alertBox(el("p", {}, errorText(reason)), button("Retry", onRefresh)),
  );
  const incomplete = memo((names: readonly string[]) =>
    alertBox(
      el("p", {}, "The data is incomplete. These lists were not loaded:"),
      nameList(names),
      el("p", {}, "Tasks from these lists are still in the queue and will appear once the lists load"),
    ),
  );
  const failureMessage = memo((failure: SaveFailure) => failureBox(failure, onDismiss));

  const queueRows = createPool(() => createQueueRow());
  const treeRows = createPool(() => createTaskRow("task-row"));
  // Эти строки не удаляются: по ним портал помнит, что раскрыто.
  const folderRows = createPool(() => createBranch("folder", el("span"), true));
  const listRows = createPool(() => createBranch("list", el("a", { target: "_blank", rel: "noopener noreferrer" }), false));

  /** Общая часть строк очереди и дерева: ручка, название и невыполненные подзадачи. */
  function createTaskRow(className: string, ...controls: readonly HTMLButtonElement[]) {
    let task: OpenTask;
    const handle = dragHandle();
    const text = el("div", { className: "task-text" });
    const actions = el("div", { className: "task-actions" });
    const count = el("span");
    const subtasks = el("ul", { className: "task-subtasks" });
    const toggle = button("", () => {
      if (!expanded.delete(task.shortId)) {
        expanded.add(task.shortId);
      }
      showSubtasks();
    });
    toggle.className = "subtasks-toggle";
    toggle.title = "Subtasks";
    toggle.append(icon("expand"), count);
    const row = el("li", { className }, handle, text, actions);
    drag.attach(handle, () => (disabled ? null : { shortId: task.shortId, title: task.title, element: row }));

    function showSubtasks(): void {
      const hasSubtasks = task.subtasks.length > 0;
      const isOpen = hasSubtasks && expanded.has(task.shortId);
      toggle.ariaExpanded = String(isOpen);
      syncChildren(actions, hasSubtasks ? [toggle, ...controls] : controls);
      syncChildren(row, isOpen ? [handle, text, actions, subtasks] : [handle, text, actions]);
    }

    return {
      element: row,
      update(next: OpenTask, ...details: HTMLElement[]) {
        task = next;
        handle.classList.toggle("disabled", disabled);
        updateLink(text, task, lists.get(task.listId), ...details);
        count.textContent = String(task.subtasks.length);
        toggle.ariaLabel = `Subtasks (${task.subtasks.length}): ${task.title}`;
        subtasks.replaceChildren(...task.subtasks.map((subtask) => el("li", {}, subtask)));
        showSubtasks();
      },
    };
  }

  function createQueueRow() {
    let task: OpenTask;
    const remove = button("", () => {
      // Safari сам не ставит фокус на нажатую кнопку.
      remove.focus({ preventScroll: true });
      onMove({ kind: "remove", task: task.shortId });
    });
    remove.className = "remove";
    remove.title = "Remove";
    remove.append(icon("remove"));
    const row = createTaskRow("task-row queue-row", remove);
    return {
      element: row.element,
      focus: () => remove.focus({ preventScroll: true }),
      update(next: OpenTask) {
        task = next;
        remove.disabled = disabled;
        remove.ariaLabel = `Remove: ${task.title}`;
        const list = lists.get(task.listId);
        row.update(task, listPath(list === undefined ? [] : folderPath(folders, list), list?.name ?? ""));
      },
    };
  }

  /** Действует только на папки и списки: подзадачи раскрывает и сворачивает стрелка у задачи. */
  function setAllOpen(open: boolean): void {
    for (const row of [...folderRows.all(), ...listRows.all()]) {
      row.setOpen(open);
    }
  }

  function folderElement({ id, name, count, folders, lists: nested }: FolderNode): HTMLElement {
    const row = folderRows.take(id);
    row.update(name, count, [...folders.map(folderElement), ...nested.map(listElement)]);
    return row.element;
  }

  function listElement({ list, tasks }: ListNode): HTMLElement {
    const row = listRows.take(list.id);
    row.name.href = listUrl(list.shortId);
    row.update(
      list.name,
      tasks.length,
      tasks.map((task) => {
        const item = treeRows.take(task.shortId);
        item.update(task);
        return item.element;
      }),
    );
    return row.element;
  }

  function renderQueue(): void {
    const rows = queue.map((task) => {
      const row = queueRows.take(task.shortId);
      row.update(task);
      return row.element;
    });
    queueRows.sweep();
    queueTitle.replaceChildren(...titleWithCount("Priority queue", queue.length));
    syncChildren(queueList, rows);
    syncChildren(queueContent, [rows.length === 0 ? queueHint : queueList]);
  }

  function renderTree(snapshot: PrioritySnapshot, waiting: readonly OpenTask[]): void {
    const nodes = buildTree({ ...snapshot, tasks: waiting }).map(folderElement);
    treeRows.sweep();
    treeTitle.replaceChildren(...titleWithCount("No priority", waiting.length));
    syncChildren(treeList, nodes);
    syncChildren(treeContent, waiting.length === 0 ? [treeEmpty] : [treeActions, treeList]);
  }

  /** Очередь и дерево или одно сообщение вместо них. */
  function mainContent(state: PriorityState, snapshot: PrioritySnapshot): HTMLElement {
    if (snapshot.tasks.length === 0) {
      empty.textContent =
        snapshot.failedLists.length > 0 ? "No open tasks in the loaded lists" : "No open tasks";
      return empty;
    }
    renderQueue();
    renderTree(snapshot, state.waiting);
    return columns;
  }

  /**
   * Возвращает фокус, который потерялся при обновлении: строку переставили или задача ушла из очереди.
   * `before` — прежняя очередь.
   */
  function restoreFocus(focused: HTMLElement, before: readonly OpenTask[], index: number): void {
    const isEnabled = !(focused as HTMLButtonElement).disabled;
    if (isEnabled && element.contains(focused)) {
      if (focused !== document.activeElement) {
        focused.focus({ preventScroll: true });
      }
      return;
    }
    if (index < 0 || disabled) {
      return;
    }
    const queued = new Set(queue.map(({ shortId }) => shortId));
    const next = before.slice(index).find(({ shortId }) => queued.has(shortId));
    if (next === undefined) {
      queueTitle.focus({ preventScroll: true });
    } else {
      queueRows.take(next.shortId).focus();
    }
  }

  function render(state: PriorityState): void {
    if (drag.isActive()) {
      deferred = state;
      return;
    }
    deferred = null;
    const before = queue;
    const focused = element.contains(document.activeElement) ? (document.activeElement as HTMLElement) : null;
    const focusedIndex =
      focused === null ? -1 : before.findIndex(({ shortId }) => queueRows.take(shortId).element.contains(focused));
    const { snapshot } = state;
    queue = state.queue;
    disabled = state.loading;
    lists = new Map(snapshot?.lists.map((list) => [list.id, list]));
    folders = new Map(snapshot?.folders.map((folder) => [folder.id, folder]));

    time.textContent = snapshot === null ? "" : `Data as of ${timeText(snapshot.loadedAt)}`;
    refreshButton.disabled = state.loading || state.saving === "saving";
    if (saving.textContent !== savingTexts[state.saving]) {
      saving.textContent = savingTexts[state.saving];
    }
    syncChildren(
      notices,
      [
        loading.show(state.loading),
        state.loadError === null ? null : loadError(state.loadError),
        snapshot === null || snapshot.failedLists.length === 0 ? null : incomplete(snapshot.failedLists),
      ].filter((node) => node !== null),
    );
    syncChildren(toast, state.failure === null ? [] : [failureMessage(state.failure)]);
    syncChildren(
      element,
      snapshot === null ? [title, notices, links] : [title, status, notices, mainContent(state, snapshot), links, toast],
    );
    if (focused !== null) {
      restoreFocus(focused, before, focusedIndex);
    }
  }

  return { element, render };
}

const titleWithCount = (text: string, count: number): Node[] => [
  document.createTextNode(`${text} `),
  el("span", { className: "count" }, tasksText(count)),
];

/** Ручка действует только от указателя, поэтому программам чтения с экрана она не нужна. */
const dragHandle = (): HTMLElement => {
  const handle = el("span", { className: "handle", ariaHidden: "true" });
  handle.append(icon("handle"));
  return handle;
};

/** Где лежит задача: папки сверху вниз, затем список. Значки те же, что в дереве. */
function listPath(folderNames: readonly string[], listName: string): HTMLElement {
  const parts = folderNames.map((name) => el("span", { className: "folder-name" }, name));
  parts[0]?.prepend(icon("folder"));
  const list = el("span", { className: "list-name" }, listName);
  list.prepend(icon("list"));
  const separated = [...parts, list].flatMap((part, index) =>
    index === 0 ? [part] : [el("span", { className: "separator" }, " › "), part],
  );
  return el("span", { className: "path" }, ...separated);
}

/** Меняет ссылку, только если изменилась задача: иначе ссылка теряла бы фокус. */
function updateLink(parent: HTMLElement, task: OpenTask, list: TodoList | undefined, ...rest: HTMLElement[]): void {
  const link = taskLink(task.title, list?.shortId ?? "", task.shortId);
  const nodes = [link, ...rest];
  if (nodes.length !== parent.children.length || nodes.some((node, i) => !node.isEqualNode(parent.children[i]!))) {
    parent.replaceChildren(...nodes);
  }
}

/** Папка или список: раскрывается, если внутри что-то есть. Нажатие на ссылку в `name` строку не раскрывает. */
function createBranch<Name extends HTMLElement>(kind: IconName & ("folder" | "list"), name: Name, open: boolean) {
  const mark = icon(kind);
  name.classList.add("branch-name");
  const count = el("span", { className: "count" });
  const children = el("ul");
  const summary = el("summary");
  const details = el("details", { open }, summary, children);
  const plain = el("div", { className: "branch" });
  const element = el("li", { className: `${kind}-branch` });
  return {
    element,
    name,
    setOpen(value: boolean) {
      details.open = value;
    },
    update(text: string, total: number, items: readonly HTMLElement[]) {
      const line = items.length > 0 ? summary : plain;
      name.textContent = text;
      count.textContent = String(total);
      syncChildren(line, [mark, name, count]);
      syncChildren(children, items);
      element.classList.toggle("muted", total === 0);
      syncChildren(element, [items.length > 0 ? details : plain]);
    },
  };
}

function failureBox(failure: SaveFailure, onDismiss: () => void): HTMLElement {
  const titles = failure.titles.map((title) => `“${title}”`).join(", ");
  return alertBox(
    el("p", {}, saveErrorText(failure)),
    el("p", {}, `Changes not saved for tasks: ${titles}`),
    failure.unread ? el("p", {}, "Click “Refresh” to see the order saved in Zenkit") : null,
    button("Close", onDismiss),
  );
}

/** Сообщение о загрузке, которое после паузы объясняет, почему она долгая. */
function createLoadingNotice() {
  let box: HTMLElement | null = null;
  let timer: ReturnType<typeof setTimeout> | undefined;
  return {
    show(isLoading: boolean): HTMLElement | null {
      if (!isLoading) {
        clearTimeout(timer);
        box = null;
      } else if (box === null) {
        const shown = loadingBox();
        box = shown;
        timer = setTimeout(() => {
          const note = "This may take up to a minute: Zenkit limits the number of requests";
          shown.append(el("p", { className: "note" }, note));
        }, SLOW_LOADING_MS);
      }
      return box;
    },
  };
}

/** Создаёт сообщение заново, только когда изменились данные: иначе его произносили бы повторно. */
function memo<T>(create: (value: T) => HTMLElement): (value: T) => HTMLElement {
  let last: { readonly value: T; readonly element: HTMLElement } | null = null;
  return (value) => {
    if (last === null || last.value !== value) {
      last = { value, element: create(value) };
    }
    return last.element;
  };
}

/** Строки экрана по идентификатору: при обновлении используются прежние элементы. */
function createPool<Key, Row>(create: () => Row) {
  let rows = new Map<Key, Row>();
  let used = new Map<Key, Row>();
  return {
    take(key: Key): Row {
      const row = used.get(key) ?? rows.get(key) ?? create();
      used.set(key, row);
      return row;
    },
    /** Все строки, взятые с прошлого вызова `sweep`. */
    all: (): Iterable<Row> => used.values(),
    /** Забывает строки, которые не понадобились с прошлого вызова. */
    sweep(): void {
      rows = used;
      used = new Map();
    },
  };
}
