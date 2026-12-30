import type { PriorityState, SaveFailure } from "../loading/priorityStore";
import type { Move, OpenTask, PrioritySnapshot, TodoList } from "../priorities/model";
import { buildTree } from "../priorities/tree";
import type { FolderNode, ListNode } from "../priorities/tree";
import { timeText } from "./dates";
import { alertBox, button, el, loadingBox, nameList, screenLink, syncChildren, taskLink } from "./dom";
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

/** Экран создаётся один раз и обновляется через `render`: строки сохраняют фокус и введённый номер. */
export function createPrioritiesView(options: PrioritiesViewOptions): PrioritiesView {
  const { navigate, onMove, onRefresh, onDismiss } = options;

  /** Показанная очередь: от неё считаются все перемещения. */
  let queue: readonly OpenTask[] = [];
  let lists: ReadonlyMap<number, TodoList> = new Map();
  let disabled = false;
  let deferred: PriorityState | null = null;
  /** Браузер может сообщить о потере фокуса, когда портал сам переставляет строку. */
  let rendering = false;
  /** Идёт событие `mousedown`: сразу после него фокус уйдёт с поля номера. */
  let pressing = false;
  /** Введённый номер, который подействует после отпускания кнопки мыши. */
  let postponed: (() => void) | null = null;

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
    "The queue is empty. Drag your most important task here or click “Add to queue” next to it",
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

  element.addEventListener(
    "mousedown",
    () => {
      pressing = true;
      setTimeout(() => (pressing = false));
    },
    true,
  );
  element.addEventListener("click", applyPostponed, true);

  /**
   * Откладывает действие до щелчка. Иначе строки сдвинулись бы, пока кнопка мыши нажата, и щелчок не попал бы
   * туда, куда целился пользователь.
   */
  function postpone(action: () => void): void {
    postponed = action;
    document.addEventListener("mouseup", afterRelease, { once: true });
    // Если начать тянуть ссылку, `mouseup` не придёт.
    document.addEventListener("dragstart", applyPostponed, { once: true });
  }

  /** Щелчок приходит сразу после `mouseup` и должен успеть раньше. */
  function afterRelease(): void {
    setTimeout(applyPostponed);
  }

  function applyPostponed(): void {
    const action = postponed;
    postponed = null;
    document.removeEventListener("mouseup", afterRelease);
    document.removeEventListener("dragstart", applyPostponed);
    action?.();
  }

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
  const treeRows = createPool(() => createTreeRow());
  // Эти строки не удаляются: по ним портал помнит, что раскрыто.
  const folderRows = createPool(() => createBranch(true));
  const listRows = createPool(() => createBranch(false));

  function createQueueRow() {
    let task: OpenTask;
    let index = 0;

    const others = () => queue.filter(({ shortId }) => shortId !== task.shortId);
    /** Ставит задачу на место с номером `target`, считая с нуля. */
    const placeAt = (target: number) =>
      onMove({ kind: "place", task: task.shortId, after: others()[target - 1]?.shortId ?? null });
    const action = (name: IconName, text: string, onClick: () => void) => {
      const control = button("", () => {
        // Safari сам не ставит фокус на нажатую кнопку.
        control.focus({ preventScroll: true });
        onClick();
      });
      control.append(icon(name));
      control.title = text;
      return { control, text };
    };
    const top = action("top", "Move to top", () => placeAt(0));
    const up = action("up", "Move up", () => placeAt(index - 1));
    const down = action("down", "Move down", () => placeAt(index + 1));
    const bottom = action("bottom", "Move to bottom", () => placeAt(queue.length - 1));
    const remove = action("remove", "Remove", () => onMove({ kind: "remove", task: task.shortId }));
    const actions = [top, up, down, bottom, remove];

    const number = el("input", { type: "text", inputMode: "numeric", autocomplete: "off", className: "place" });
    let shownNumber = "";
    const showNumber = () => {
      shownNumber = String(index + 1);
      number.value = shownNumber;
    };
    const commit = () => {
      if (rendering) {
        return;
      }
      const typed = number.value.trim();
      const place = /^\d+$/.test(typed) ? Number(typed) : 0;
      showNumber();
      const apply = () => {
        const target = Math.min(place, queue.length);
        if (target >= 1 && target !== index + 1 && !disabled) {
          placeAt(target - 1);
        }
      };
      if (pressing) {
        postpone(apply);
      } else {
        apply();
      }
    };
    number.addEventListener("keydown", (event) => {
      if (event.key === "Enter") {
        commit();
      }
    });
    number.addEventListener("blur", commit);
    number.addEventListener("pointerdown", () => (number.inputMode = "numeric"));

    const handle = dragHandle();
    const text = el("div", { className: "task-text" });
    const row = el(
      "li",
      { className: "task-row queue-row" },
      handle,
      number,
      text,
      el("div", { className: "task-actions" }, ...actions.map(({ control }) => control)),
    );
    drag.attach(handle, () => (disabled ? null : { shortId: task.shortId, title: task.title, element: row }));

    return {
      element: row,
      /** Экранная клавиатура появится, только когда пользователь сам нажмёт на поле. */
      focusNumber() {
        number.inputMode = "none";
        number.focus({ preventScroll: true });
      },
      /** Убирает недописанный номер, если поле потеряло фокус при обновлении экрана. */
      forgetTyped() {
        if (number !== document.activeElement && number.value !== shownNumber) {
          showNumber();
        }
      },
      update(next: OpenTask, position: number) {
        task = next;
        index = position;
        const isTyping = number === document.activeElement && number.value !== shownNumber;
        if (!isTyping) {
          showNumber();
        }
        const isFirst = index === 0;
        const isLast = index === queue.length - 1;
        number.disabled = disabled;
        number.ariaLabel = `Position in queue: ${task.title}`;
        for (const { control, text: name } of actions) {
          control.ariaLabel = `${name}: ${task.title}`;
        }
        top.control.disabled = up.control.disabled = disabled || isFirst;
        down.control.disabled = bottom.control.disabled = disabled || isLast;
        remove.control.disabled = disabled;
        handle.classList.toggle("disabled", disabled);
        const list = lists.get(task.listId);
        updateLink(text, task, list, el("span", { className: "list-name" }, list?.name ?? ""));
      },
    };
  }

  function createTreeRow() {
    let task: OpenTask;
    const add = button("Add to queue", () =>
      onMove({ kind: "place", task: task.shortId, after: queue.at(-1)?.shortId ?? null }),
    );
    const handle = dragHandle();
    const text = el("div", { className: "task-text" });
    const row = el("li", { className: "task-row" }, handle, text, add);
    drag.attach(handle, () => (disabled ? null : { shortId: task.shortId, title: task.title, element: row }));
    return {
      element: row,
      update(next: OpenTask) {
        task = next;
        add.disabled = disabled;
        add.ariaLabel = `Add to queue: ${task.title}`;
        handle.classList.toggle("disabled", disabled);
        updateLink(text, task, lists.get(task.listId));
      },
    };
  }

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
    const rows = queue.map((task, index) => {
      const row = queueRows.take(task.shortId);
      row.update(task, index);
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
   * Возвращает фокус, который потерялся при обновлении: строку переставили, кнопка отключилась или задача ушла из
   * очереди. `before` — прежняя очередь.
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
      queueRows.take(next.shortId).focusNumber();
    }
  }

  function render(state: PriorityState): void {
    if (drag.isActive()) {
      deferred = state;
      return;
    }
    deferred = null;
    rendering = true;
    const before = queue;
    const focused = element.contains(document.activeElement) ? (document.activeElement as HTMLElement) : null;
    const focusedIndex =
      focused === null ? -1 : before.findIndex(({ shortId }) => queueRows.take(shortId).element.contains(focused));
    const { snapshot } = state;
    queue = state.queue;
    disabled = state.loading;
    lists = new Map(snapshot?.lists.map((list) => [list.id, list]));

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
    queue.forEach(({ shortId }) => queueRows.take(shortId).forgetTyped());
    rendering = false;
  }

  return { element, render };
}

const titleWithCount = (text: string, count: number): Node[] => [
  document.createTextNode(`${text} `),
  el("span", { className: "count" }, tasksText(count)),
];

/** Те же действия доступны кнопками, поэтому программам чтения с экрана ручка не нужна. */
const dragHandle = (): HTMLElement => {
  const handle = el("span", { className: "handle", ariaHidden: "true" });
  handle.append(icon("handle"));
  return handle;
};

/** Меняет ссылку, только если изменилась задача: иначе ссылка теряла бы фокус. */
function updateLink(parent: HTMLElement, task: OpenTask, list: TodoList | undefined, ...rest: HTMLElement[]): void {
  const link = taskLink(task.title, list?.shortId ?? "", task.shortId);
  const nodes = [link, ...rest];
  if (nodes.length !== parent.children.length || nodes.some((node, i) => !node.isEqualNode(parent.children[i]!))) {
    parent.replaceChildren(...nodes);
  }
}

/** Папка или список: раскрывается, если внутри что-то есть. */
function createBranch(open: boolean) {
  const name = el("span", { className: "branch-name" });
  const count = el("span", { className: "count" });
  const children = el("ul");
  const summary = el("summary");
  const details = el("details", { open }, summary, children);
  const plain = el("div", { className: "branch" });
  const element = el("li");
  return {
    element,
    setOpen(value: boolean) {
      details.open = value;
    },
    update(text: string, total: number, items: readonly HTMLElement[]) {
      const line = items.length > 0 ? summary : plain;
      name.textContent = text;
      count.textContent = String(total);
      syncChildren(line, [name, count]);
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
