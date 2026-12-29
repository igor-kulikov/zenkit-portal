/** Строка очереди и её положение на экране. */
export interface DropRow {
  readonly shortId: string;
  readonly top: number;
  readonly bottom: number;
}

export interface DragOptions {
  /** Где можно отпустить задачу. */
  readonly area: HTMLElement;
  /** Строки очереди сверху вниз. */
  readonly rows: () => readonly { readonly shortId: string; readonly element: HTMLElement }[];
  readonly onDrop: (task: string, after: string | null) => void;
  /** Жест закончился, чем бы он ни закончился. Вызывается после `onDrop`. */
  readonly onEnd: () => void;
}

export interface Drag {
  /** Позволяет тянуть задачу за `handle`. Пока `task` возвращает `null`, жест не начинается. */
  attach(handle: HTMLElement, task: () => DraggedTask | null): void;
  isActive(): boolean;
}

export interface DraggedTask {
  readonly shortId: string;
  readonly title: string;
  /** Строка, которая на время жеста приглушается. */
  readonly element: HTMLElement;
}

interface Gesture {
  readonly task: DraggedTask;
  readonly pointerId: number;
  /** Название задачи рядом с указателем. */
  readonly ghost: HTMLElement;
  readonly isTouch: boolean;
  readonly startX: number;
  readonly startY: number;
  x: number;
  y: number;
  /** После какой задачи встанет эта; `undefined`, если указатель вне очереди. */
  after: string | null | undefined;
  /** Указатель сдвинулся достаточно, чтобы начать прокрутку. */
  shifted: boolean;
  frame: number;
}

/** После какой задачи встанет `dragged`, если отпустить её на высоте `y`: решает середина строки. */
export function dropAfter(rows: readonly DropRow[], y: number, dragged: string): string | null {
  return rows.findLast(({ shortId, top, bottom }) => shortId !== dragged && (top + bottom) / 2 < y)?.shortId ?? null;
}

/** На каком расстоянии от края начинается прокрутка. */
const EDGE = 56;
/** Наибольшая скорость прокрутки, точек в секунду. */
const MAX_SPEED = 900;
/** Насколько сдвинуть указатель, чтобы нажатие у края экрана стало перетаскиванием и началась прокрутка. */
const MIN_SHIFT = 6;
/** Отступы названия от указателя и от края окна вместе. */
const GHOST_MARGIN = 24;
/** После долгой паузы между кадрами прокрутка не должна прыгнуть. */
const MAX_FRAME_MS = 50;

/** С какой скоростью прокручивать область от `top` до `bottom`, точек в секунду; вверх — меньше нуля. */
export function scrollSpeed(y: number, top: number, bottom: number): number {
  const edge = Math.min(EDGE, (bottom - top) / 3);
  const depth = (distance: number) => Math.min(Math.max(1 - distance / edge, 0), 1);
  return MAX_SPEED * (depth(bottom - y) - depth(y - top));
}

/**
 * Перетаскивание за ручку мышью и пальцем. События слушает документ: если ручка исчезнет со страницы, браузер
 * перестанет присылать их ей.
 */
export function createDrag({ area, rows, onDrop, onEnd }: DragOptions): Drag {
  let gesture: Gesture | null = null;

  function start(event: PointerEvent, handle: HTMLElement, task: DraggedTask): void {
    // Иначе браузер начал бы выделять текст.
    event.preventDefault();
    // С захватом события приходят, даже когда мышь вышла за пределы окна.
    handle.setPointerCapture?.(event.pointerId);
    const ghost = document.createElement("div");
    ghost.className = "drag-ghost";
    ghost.ariaHidden = "true";
    ghost.textContent = task.title;
    const { pointerId, clientX: x, clientY: y } = event;
    const isTouch = event.pointerType === "touch";
    const frame = requestAnimationFrame(scrollFrom(null));
    gesture = { task, pointerId, ghost, isTouch, startX: x, startY: y, x, y, after: undefined, shifted: false, frame };
    document.addEventListener("pointermove", onMove);
    document.addEventListener("pointerup", onUp);
    document.addEventListener("pointercancel", onCancel);
    document.addEventListener("keydown", onKey, true);
  }

  function onMove(event: PointerEvent): void {
    if (gesture?.pointerId === event.pointerId) {
      gesture.x = event.clientX;
      gesture.y = event.clientY;
      update(gesture);
    }
  }

  function onUp(event: PointerEvent): void {
    if (gesture?.pointerId === event.pointerId) {
      gesture.x = event.clientX;
      gesture.y = event.clientY;
      update(gesture);
      finish(gesture.after);
    }
  }

  function onCancel(event: PointerEvent): void {
    if (gesture?.pointerId === event.pointerId) {
      finish(undefined);
    }
  }

  function onKey(event: KeyboardEvent): void {
    if (event.key === "Escape") {
      event.preventDefault();
      event.stopPropagation();
      finish(undefined);
    }
  }

  /** Очередь прокручивается отдельно от страницы. */
  const isColumn = () => getComputedStyle(area).overflowY === "auto";

  function currentSpeed(x: number, y: number): number {
    if (!isColumn()) {
      return scrollSpeed(y, 0, innerHeight);
    }
    const { left, right, top, bottom } = area.getBoundingClientRect();
    // Край колонки может быть за краем окна.
    return x >= left && x <= right ? scrollSpeed(y, Math.max(top, 0), Math.min(bottom, innerHeight)) : 0;
  }

  /** Кадр прокрутки: указатель может стоять у края неподвижно, поэтому событий от него мало. */
  const scrollFrom =
    (previous: { readonly time: number; readonly position: number } | null) =>
    (time: number): void => {
      if (gesture === null) {
        return;
      }
      const { x, y, startX, startY } = gesture;
      gesture.shifted ||= Math.hypot(x - startX, y - startY) >= MIN_SHIFT;
      const page = document.scrollingElement ?? document.documentElement;
      const speed = currentSpeed(x, y);
      if (previous !== null && gesture.shifted && speed !== 0) {
        const step = (speed * Math.min(time - previous.time, MAX_FRAME_MS)) / 1000;
        // Дробную часть браузер может отбросить, и медленная прокрутка не сдвинулась бы с места.
        const shift = Math.sign(step) * Math.ceil(Math.abs(step));
        const before = area.scrollTop;
        if (isColumn()) {
          area.scrollTop += shift;
        }
        // На узком экране прокручивается вся страница, в низком окне — и колонка, и страница.
        if (area.scrollTop === before) {
          page.scrollTop += shift;
        }
      }
      const position = area.scrollTop + page.scrollTop;
      if (previous !== null && position !== previous.position && gesture.ghost.isConnected) {
        update(gesture);
      }
      gesture.frame = requestAnimationFrame(scrollFrom({ time, position }));
    };

  function update(current: Gesture): void {
    const { task, ghost, x, y } = current;
    if (!ghost.isConnected) {
      document.body.append(ghost);
      task.element.classList.add("dragged");
    }
    // Атрибут style в HTML запретила бы политика CSP, а свойства из скрипта она разрешает.
    ghost.style.transform = ghostPlace(current);
    const { left, right, top, bottom } = area.getBoundingClientRect();
    const inside = area.isConnected && x >= left && x <= right && y >= top && y <= bottom;
    current.after = inside ? dropAfter(positions(), y, task.shortId) : undefined;
    showPlace(current.after);
  }

  /** Название стоит ниже указателя, а под пальцем и у нижнего края окна — выше, чтобы его было видно. */
  function ghostPlace({ ghost, isTouch, x, y }: Gesture): string {
    const width = ghost.offsetWidth + GHOST_MARGIN;
    const height = ghost.offsetHeight + GHOST_MARGIN;
    const isAbove = isTouch ? y >= height : y + height > innerHeight;
    return `translate(${Math.max(Math.min(x, innerWidth - width), 0)}px, ${isAbove ? y - height : y}px)`;
  }

  const positions = (): DropRow[] =>
    rows().map(({ shortId, element }) => {
      const { top, bottom } = element.getBoundingClientRect();
      return { shortId, top, bottom };
    });

  /** Линия там, куда встанет задача. */
  function showPlace(after: string | null | undefined): void {
    rows().forEach(({ shortId, element }, index) => {
      element.classList.toggle("drop-after", shortId === after);
      element.classList.toggle("drop-before", after === null && index === 0);
    });
    area.classList.toggle("drop-empty", after === null && rows().length === 0);
  }

  function finish(after: string | null | undefined): void {
    if (gesture === null) {
      return;
    }
    const { task, ghost, frame } = gesture;
    gesture = null;
    cancelAnimationFrame(frame);
    document.removeEventListener("pointermove", onMove);
    document.removeEventListener("pointerup", onUp);
    document.removeEventListener("pointercancel", onCancel);
    document.removeEventListener("keydown", onKey, true);
    ghost.remove();
    task.element.classList.remove("dragged");
    showPlace(undefined);

    const order = rows().map(({ shortId }) => shortId);
    const place = order.indexOf(task.shortId);
    const isSamePlace = place >= 0 && after === (order[place - 1] ?? null);
    if (after !== undefined && !isSamePlace) {
      onDrop(task.shortId, after);
    }
    onEnd();
  }

  return {
    attach(handle, task) {
      handle.addEventListener("pointerdown", (event) => {
        const dragged = gesture === null && event.isPrimary && event.button === 0 ? task() : null;
        if (dragged !== null) {
          start(event, handle, dragged);
        }
      });
    },
    isActive: () => gesture !== null,
  };
}
