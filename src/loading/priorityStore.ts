import type { ListFields, Move, OpenTask, PrioritySnapshot } from "../priorities/model";
import { placementWrites } from "../priorities/placement";
import type { PriorityWrite } from "../priorities/placement";
import { applyMove, buildQueue } from "../priorities/queue";
import type { PriorityApi } from "../zenkit/api";
import { ZenkitError } from "../zenkit/errors";
import type { ZenkitErrorReason } from "../zenkit/errors";
import { loadPriorities } from "./priorities";

/** `wrong-type` — поле приоритета в списке не числовое, `gone` — задачи нет среди открытых. */
export type SaveFailureReason = ZenkitErrorReason | "wrong-type" | "gone";

export interface SaveFailure {
  readonly reason: SaveFailureReason;
  /** Название списка, на котором случился сбой. */
  readonly listName: string;
  /** Названия задач из отменённых перемещений; первой — та, на которой случился сбой. */
  readonly titles: readonly string[];
  /** Прочитать задачи после сбоя не удалось, поэтому показанный порядок может отличаться от сохранённого. */
  readonly unread: boolean;
}

export interface PriorityState {
  /** Подтверждённые данные; `null`, пока загрузка ни разу не удалась. */
  readonly snapshot: PrioritySnapshot | null;
  /** Очередь на экране: к подтверждённой применены ещё не сохранённые перемещения. */
  readonly queue: readonly OpenTask[];
  /** Остальные открытые задачи; `priority` у них всегда `null`. */
  readonly waiting: readonly OpenTask[];
  readonly loading: boolean;
  /** Почему не удалась последняя загрузка. */
  readonly loadError: ZenkitErrorReason | null;
  /** `unchanged` — перемещений ещё не было или последнее не удалось. */
  readonly saving: "unchanged" | "saving" | "saved";
  readonly failure: SaveFailure | null;
}

export interface PriorityStore {
  state(): PriorityState;
  /** Вызывает `listener` после каждого изменения; возвращает функцию отписки. */
  subscribe(listener: () => void): () => void;
  /**
   * Загружает данные заново, если они уже не загружаются и ничего не сохраняется. Автоматическая загрузка
   * оставляет сведения о сбое сохранения: пользователь мог их ещё не увидеть.
   */
  load(options?: { readonly automatic?: boolean }): Promise<void>;
  move(move: Move): void;
  dismissFailure(): void;
  /** Останавливает сохранение и больше не вызывает слушателей. */
  close(): void;
}

export interface PriorityStoreOptions {
  readonly api: PriorityApi;
  readonly clock: () => number;
  readonly createUuid: () => string;
}

interface PendingMove {
  readonly move: Move;
  readonly title: string;
  readonly listId: number;
}

/** Что портал отправлял последним, когда сохранял перемещение. */
interface Attempt {
  listId: number;
  write: { readonly shortId: string; readonly value: number | null } | null;
}

class WrongFieldType extends Error {}

/** Хранит подтверждённые данные экрана приоритетов и по одному сохраняет перемещения (data-model.md). */
export function createPriorityStore({ api, clock, createUuid }: PriorityStoreOptions): PriorityStore {
  const listeners = new Set<() => void>();
  /** Название и список каждой задачи, которую портал видел: их нужно показать, даже если задача исчезла. */
  const seen = new Map<string, OpenTask>();
  let confirmed: PrioritySnapshot | null = null;
  let pending: PendingMove[] = [];
  let loading = false;
  let running = false;
  let closed = false;
  let loadError: ZenkitErrorReason | null = null;
  let saving: PriorityState["saving"] = "unchanged";
  let failure: SaveFailure | null = null;
  let state = currentState();

  function currentState(): PriorityState {
    const tasks = confirmed?.tasks ?? [];
    const queue = pending.reduce((shown, { move }) => applyMove(shown, tasks, move), buildQueue(tasks));
    const queued = new Set(queue.map(({ shortId }) => shortId));
    const waiting = tasks
      .filter(({ shortId }) => !queued.has(shortId))
      .map((task) => (task.priority === null ? task : { ...task, priority: null }));
    return { snapshot: confirmed, queue, waiting, loading, loadError, saving, failure };
  }

  function update(): void {
    if (!closed) {
      state = currentState();
      listeners.forEach((listener) => listener());
    }
  }

  function confirm(snapshot: PrioritySnapshot): void {
    confirmed = snapshot;
    loadError = null;
    snapshot.tasks.forEach((task) => seen.set(task.shortId, task));
  }

  async function load({ automatic = false } = {}): Promise<void> {
    if (closed || loading || pending.length > 0) {
      return;
    }
    loading = true;
    loadError = null;
    if (!automatic) {
      failure = null;
    }
    update();
    try {
      confirm(await loadPriorities(api, clock(), confirmed?.fields));
    } catch (error) {
      loadError = reasonOf(error);
    }
    loading = false;
    update();
    // Задачу могли начать тянуть ещё до загрузки, а отпустить во время неё.
    void run();
  }

  /** Сохраняет ожидающие перемещения по одному. */
  async function run(): Promise<void> {
    if (running || loading) {
      return;
    }
    running = true;
    while (!closed && pending[0] !== undefined) {
      const failed = await save(pending[0]);
      if (failed === null) {
        pending = pending.slice(1);
        saving = pending.length > 0 ? "saving" : "saved";
      } else {
        const { reason, listId, unread } = failed;
        failure = {
          reason,
          listName: confirmed?.lists.find(({ id }) => id === listId)?.name ?? "",
          titles: [...new Map(pending.map(({ move, title }) => [move.task, title])).values()],
          unread,
        };
        pending = [];
        saving = "unchanged";
      }
      update();
    }
    running = false;
  }

  /** Возвращает `null`, если перемещение сохранено. */
  async function save(
    item: PendingMove,
  ): Promise<{ reason: SaveFailureReason; listId: number; unread: boolean } | null> {
    const attempt: Attempt = { listId: item.listId, write: null };
    try {
      await send(item.move, attempt);
      return null;
    } catch (error) {
      if (error instanceof WrongFieldType) {
        return { reason: "wrong-type", listId: attempt.listId, unread: false };
      }
      return recover(item, attempt, reasonOf(error));
    }
  }

  async function send(move: Move, attempt: Attempt): Promise<void> {
    const task = data().tasks.find(({ shortId }) => shortId === move.task);
    if (task === undefined) {
      throw new ZenkitError("rejected", "Задачи нет среди открытых");
    }
    attempt.listId = task.listId;
    if (move.kind === "remove") {
      if (task.priority !== null) {
        await write({ shortId: task.shortId, value: null }, attempt);
      }
      return;
    }
    await ensureField(task.listId);
    const { tasks, closedTasks } = data();
    const writes: PriorityWrite[] = placementWrites(buildQueue(tasks), closedTasks, move.task, move.after);
    for (const item of writes) {
      await write(item, attempt);
    }
  }

  /** Записывает одно значение; после ответа Zenkit оно считается подтверждённым. */
  async function write(item: { shortId: string; value: number | null }, attempt: Attempt): Promise<void> {
    const { shortId, value } = item;
    const { tasks, closedTasks, fields } = data();
    const { listId } = [...tasks, ...closedTasks].find((task) => task.shortId === shortId)!;
    attempt.listId = listId;
    attempt.write = item;
    await api.setPriority({ listId, shortId, field: fields.get(listId)!.priority!, value });
    const { tasks: open, closedTasks: done, ...others } = data();
    confirmed = {
      ...others,
      tasks: open.map((task) => (task.shortId === shortId ? { ...task, priority: value } : task)),
      closedTasks: done.map((task) =>
        task.shortId === shortId && value !== null ? { ...task, priority: value } : task,
      ),
    };
  }

  /** Создаёт в списке поле приоритета, если его ещё нет (contracts/zenkit-api.md, раздел «Добавление поля»). */
  async function ensureField(listId: number): Promise<void> {
    if (hasField(data().fields.get(listId)?.priority ?? null)) {
      return;
    }
    // Поле могли уже создать на другом устройстве.
    if (hasField((await readFields(listId)).priority)) {
      return;
    }
    try {
      const added = remember(listId, await api.addPriorityField(listId, createUuid()));
      if (added.priority === null) {
        throw new ZenkitError("unexpected", "Неожиданный ответ Zenkit: нового поля нет в списке");
      }
    } catch (error) {
      // Запрос мог выполниться, хотя ответ не пришёл. Отправлять его снова нельзя: появилось бы второе поле.
      const fields = await readFields(listId).catch((reading: unknown) => {
        reasonOf(reading);
        return null;
      });
      if (fields === null || !hasField(fields.priority)) {
        throw error;
      }
    }
  }

  function hasField(priority: ListFields["priority"]): boolean {
    if (priority === "wrong-type") {
      throw new WrongFieldType();
    }
    return priority !== null;
  }

  const readFields = async (listId: number) => remember(listId, await api.listFields(listId));

  function remember(listId: number, fields: Omit<ListFields, "loadedAt">): ListFields {
    const known = { ...fields, loadedAt: clock() };
    confirmed = { ...data(), fields: new Map(data().fields).set(listId, known) };
    return known;
  }

  /** После сбоя читает данные заново: запись могла выполниться, хотя ответ не пришёл. */
  async function recover(item: PendingMove, attempt: Attempt, reason: ZenkitErrorReason) {
    const failed = { reason, listId: attempt.listId, unread: true };
    if (closed) {
      return failed;
    }
    const known = new Map(data().fields);
    if (reason === "rejected") {
      // Возможно, поля, в которое портал писал, больше нет.
      known.delete(attempt.listId);
    }
    try {
      confirm(await loadPriorities(api, clock(), known));
    } catch (error) {
      loadError = reasonOf(error) === "key-rejected" ? "key-rejected" : loadError;
      return failed;
    }
    const { tasks, closedTasks, fields } = data();
    if (!fields.has(item.listId) || !fields.has(attempt.listId)) {
      return failed;
    }
    const task = tasks.find(({ shortId }) => shortId === item.move.task);
    if (task === undefined) {
      return { ...failed, reason: "gone" as const, unread: false };
    }
    // Последней могла быть записана соседняя задача, если перемещаемой новое значение не понадобилось.
    const saved =
      (attempt.write?.shortId === task.shortId && attempt.write.value === task.priority) ||
      (item.move.kind === "place" &&
        placementWrites(buildQueue(tasks), closedTasks, task.shortId, item.move.after).length === 0);
    return saved ? null : { ...failed, unread: false };
  }

  /** Перемещения принимаются только после первой загрузки, а потом данные уже не исчезают. */
  function data(): PrioritySnapshot {
    if (confirmed === null) {
      throw new Error("Данные ещё не загружены");
    }
    return confirmed;
  }

  return {
    state: () => state,
    subscribe(listener) {
      listeners.add(listener);
      return () => listeners.delete(listener);
    },
    load,
    move(move) {
      const task = seen.get(move.task);
      if (closed || task === undefined) {
        return;
      }
      pending = [...pending, { move, title: task.title, listId: task.listId }];
      saving = "saving";
      failure = null;
      update();
      void run();
    },
    dismissFailure() {
      failure = null;
      update();
    },
    close() {
      closed = true;
      listeners.clear();
    },
  };
}

/** Ошибка в коде портала видна в консоли, а экран продолжает работать. */
function reasonOf(error: unknown): ZenkitErrorReason {
  if (error instanceof ZenkitError) {
    return error.reason;
  }
  void Promise.reject(error);
  return "unexpected";
}
