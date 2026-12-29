import { afterEach, beforeEach, describe, expect, test, vi } from "vitest";
import { createDrag, dropAfter, scrollSpeed } from "../../src/ui/drag";
import type { Drag, DropRow } from "../../src/ui/drag";

const ROW = 40;
const row = (shortId: string, index: number): DropRow => ({ shortId, top: index * ROW, bottom: (index + 1) * ROW });

describe("dropAfter", () => {
  const rows = ["a", "b", "c"].map(row);

  test.each([
    [0, null],
    [19, null],
    [21, "a"],
    [59, "a"],
    [61, "b"],
    [99, "b"],
    [101, "c"],
    [5000, "c"],
    [-50, null],
  ])("задача из дерева на высоте %i — после %s", (y, after) => {
    expect(dropAfter(rows, y, "new")).toBe(after);
  });

  test("сама перетаскиваемая задача не считается", () => {
    expect(dropAfter(rows, 70, "b")).toBe("a");
    expect(dropAfter(rows, 30, "a")).toBeNull();
    expect(dropAfter(rows, 110, "c")).toBe("b");
  });

  test("пустая очередь", () => {
    expect(dropAfter([], 10, "new")).toBeNull();
  });
});

describe("scrollSpeed", () => {
  test("в середине не прокручивается", () => {
    expect(scrollSpeed(200, 0, 400)).toBe(0);
    expect(scrollSpeed(60, 0, 400)).toBe(0);
    expect(scrollSpeed(340, 0, 400)).toBe(0);
  });

  test("у верхнего края — вверх, у нижнего — вниз, чем ближе, тем быстрее", () => {
    expect(scrollSpeed(30, 0, 400)).toBeLessThan(0);
    expect(scrollSpeed(10, 0, 400)).toBeLessThan(scrollSpeed(30, 0, 400));
    expect(scrollSpeed(370, 0, 400)).toBe(-scrollSpeed(30, 0, 400));
    expect(scrollSpeed(390, 0, 400)).toBeGreaterThan(scrollSpeed(370, 0, 400));
  });

  test("за краем скорость наибольшая и дальше не растёт", () => {
    expect(scrollSpeed(-300, 0, 400)).toBe(scrollSpeed(0, 0, 400));
    expect(scrollSpeed(900, 0, 400)).toBe(scrollSpeed(400, 0, 400));
  });

  test("в низкой области края не перекрывают друг друга", () => {
    expect(scrollSpeed(30, 0, 60)).toBe(0);
    expect(scrollSpeed(10, 0, 60)).toBeLessThan(0);
    expect(scrollSpeed(50, 0, 60)).toBeGreaterThan(0);
  });
});

describe("жест", () => {
  const onDrop = vi.fn();
  const onEnd = vi.fn();
  let area: HTMLElement;
  let outside: HTMLElement;
  let order: string[];
  let enabled: boolean;
  let drag: Drag;
  let items: Map<string, HTMLElement>;

  /** В jsdom нет размеров элементов, поэтому они заданы: строки очереди по 40 точек, область — 200 × 400. */
  function place(element: HTMLElement, left: number, top: number, width: number, height: number) {
    element.getBoundingClientRect = () => new DOMRect(left, top, width, height);
  }

  function setup(...tasks: string[]) {
    order = tasks;
    items = new Map();
    area = document.createElement("section");
    outside = document.createElement("section");
    document.body.replaceChildren(area, outside);
    place(area, 0, 0, 200, 400);
    drag = createDrag({
      area,
      rows: () => order.map((shortId) => ({ shortId, element: items.get(shortId)! })),
      onDrop,
      onEnd,
    });
    [...tasks, "new"].forEach((shortId, index) => {
      const element = document.createElement("div");
      const handle = document.createElement("span");
      element.append(handle);
      (shortId === "new" ? outside : area).append(element);
      items.set(shortId, element);
      place(element, 0, index * ROW, 200, ROW);
      drag.attach(handle, () => (enabled ? { shortId, title: `Задача ${shortId}`, element } : null));
    });
  }

  const pointer = (type: string, x: number, y: number, fields: PointerEventInit = {}) =>
    new PointerEvent(type, { bubbles: true, cancelable: true, pointerId: 1, isPrimary: true, clientX: x, clientY: y, ...fields });
  const handleOf = (shortId: string) => items.get(shortId)!.querySelector("span")!;
  const press = (shortId: string, fields: PointerEventInit = {}) =>
    handleOf(shortId).dispatchEvent(pointer("pointerdown", 10, 10, fields));
  const move = (y: number, x = 10, fields: PointerEventInit = {}) =>
    document.dispatchEvent(pointer("pointermove", x, y, fields));
  const release = (y: number, x = 10, fields: PointerEventInit = {}) =>
    document.dispatchEvent(pointer("pointerup", x, y, fields));
  const ghost = () => document.querySelector<HTMLElement>(".drag-ghost");
  const marked = (name: string) => [...items].filter(([, element]) => element.classList.contains(name)).map(([id]) => id);

  beforeEach(() => {
    vi.clearAllMocks();
    enabled = true;
    setup("a", "b", "c");
  });

  test("вниз и вверх внутри очереди", () => {
    press("a");
    move(70);
    release(110);
    expect(onDrop).toHaveBeenLastCalledWith("a", "c");
    press("c");
    release(30);
    expect(onDrop).toHaveBeenLastCalledWith("c", "a");
    press("c");
    release(5);
    expect(onDrop).toHaveBeenLastCalledWith("c", null);
    expect(onEnd).toHaveBeenCalledTimes(3);
  });

  test("из дерева в очередь и ниже последней задачи", () => {
    press("new");
    release(70);
    expect(onDrop).toHaveBeenLastCalledWith("new", "b");
    press("new");
    release(399);
    expect(onDrop).toHaveBeenLastCalledWith("new", "c");
  });

  test("в пустую очередь", () => {
    setup();
    press("new");
    move(200);
    expect(area.classList.contains("drop-empty")).toBe(true);
    release(200);
    expect(onDrop.mock.calls).toEqual([["new", null]]);
    expect(area.classList.contains("drop-empty")).toBe(false);
  });

  test("видно название у указателя, приглушённую строку и линию на новом месте", () => {
    press("a");
    move(110, 30);
    expect(ghost()?.textContent).toBe("Задача a");
    expect(ghost()?.style.transform).toBe("translate(30px, 110px)");
    expect(ghost()?.getAttribute("aria-hidden")).toBe("true");
    expect([marked("dragged"), marked("drop-after"), marked("drop-before")]).toEqual([["a"], ["c"], []]);
    move(5);
    expect([marked("drop-after"), marked("drop-before")]).toEqual([[], ["a"]]);
    move(5, 500);
    expect([marked("drop-after"), marked("drop-before")]).toEqual([[], []]);
    release(110);
    expect([ghost(), marked("dragged"), marked("drop-after")]).toEqual([null, [], []]);
  });

  test("название не выходит за край окна, а палец его не закрывает", () => {
    const place = () => ghost()?.style.transform;
    press("a");
    move(110);
    Object.defineProperties(ghost(), { offsetWidth: { value: 100 }, offsetHeight: { value: 30 } });
    move(innerHeight - 10, innerWidth - 10);
    expect(place()).toBe(`translate(${innerWidth - 124}px, ${innerHeight - 64}px)`);
    release(500, 500);

    press("a", { pointerType: "touch" });
    move(110);
    Object.defineProperties(ghost(), { offsetWidth: { value: 100 }, offsetHeight: { value: 30 } });
    move(110);
    expect(place()).toBe("translate(10px, 56px)");
    move(20);
    expect(place()).toBe("translate(10px, 20px)");
    release(500, 500);
  });

  test("отпускание вне очереди ничего не меняет", () => {
    press("a");
    move(110);
    release(110, 201);
    press("a");
    release(401);
    expect(onDrop).not.toHaveBeenCalled();
    expect(onEnd).toHaveBeenCalledTimes(2);
    expect(drag.isActive()).toBe(false);
  });

  test("Esc и прерванный жест ничего не меняют", () => {
    press("a");
    move(110);
    const escape = new KeyboardEvent("keydown", { key: "Escape", cancelable: true });
    document.dispatchEvent(escape);
    expect(escape.defaultPrevented).toBe(true);
    release(110);
    press("a");
    move(110);
    document.dispatchEvent(pointer("pointercancel", 10, 110));
    release(110);
    expect(onDrop).not.toHaveBeenCalled();
    expect(onEnd).toHaveBeenCalledTimes(2);
    expect(ghost()).toBeNull();
  });

  test("прежнее место и нажатие без движения ничего не меняют", () => {
    press("b");
    release(50);
    press("b");
    move(300);
    release(30);
    press("a");
    release(10);
    press("c");
    release(390);
    expect(onDrop).not.toHaveBeenCalled();
    expect(onEnd).toHaveBeenCalledTimes(4);
  });

  test("другие кнопки мыши, второй палец и отключённые действия жест не начинают", () => {
    press("a", { button: 2 });
    press("a", { isPrimary: false });
    enabled = false;
    press("a");
    expect(drag.isActive()).toBe(false);
    release(110);
    expect(onEnd).not.toHaveBeenCalled();
  });

  test("второй палец не меняет идущий жест", () => {
    press("a");
    move(70);
    press("c", { pointerId: 2, isPrimary: false });
    move(110, 10, { pointerId: 2 });
    expect(marked("drop-after")).toEqual(["b"]);
    release(110, 10, { pointerId: 2 });
    document.dispatchEvent(pointer("pointercancel", 10, 110, { pointerId: 2 }));
    expect(drag.isActive()).toBe(true);
    release(70);
    expect(onDrop.mock.calls).toEqual([["a", "b"]]);
  });

  describe("прокрутка у края", () => {
    const FRAMES = 20;
    const wait = (frames = FRAMES) => {
      for (let i = 0; i < frames; i++) {
        vi.advanceTimersToNextFrame();
      }
    };
    /** Строки сдвигаются вместе с прокруткой `scroller`. */
    const scrollRows = (scroller: Element) =>
      [...items.values()].forEach((element, index) => {
        element.getBoundingClientRect = () => new DOMRect(0, index * ROW - scroller.scrollTop, 200, ROW);
      });

    beforeEach(() => {
      vi.useFakeTimers();
      document.documentElement.scrollTop = 0;
    });
    afterEach(() => {
      vi.useRealTimers();
      document.documentElement.scrollTop = 0;
    });

    test("колонка, которая прокручивается сама: место пересчитывается, пока указатель неподвижен", () => {
      area.style.overflowY = "auto";
      place(area, 0, 0, 200, 100);
      scrollRows(area);
      press("a");
      move(95);
      expect(marked("drop-after")).toEqual(["b"]);
      wait();
      expect(area.scrollTop).toBeGreaterThan(ROW);
      expect(document.documentElement.scrollTop).toBe(0);
      expect(marked("drop-after")).toEqual(["c"]);
      release(95);
      expect(onDrop.mock.calls).toEqual([["a", "c"]]);
    });

    test("колонка выше окна: прокрутка начинается у края окна, а после колонки прокручивается страница", () => {
      area.style.overflowY = "auto";
      place(area, 0, 100, 200, innerHeight);
      let position = 0;
      Object.defineProperty(area, "scrollTop", { get: () => position, set: (value) => (position = Math.min(value, 50)) });
      press("a");
      move(innerHeight - 5);
      wait();
      expect(position).toBe(50);
      expect(document.documentElement.scrollTop).toBeGreaterThan(0);
    });

    test("над соседней колонкой очередь не прокручивается", () => {
      area.style.overflowY = "auto";
      press("new");
      move(395, 300);
      wait();
      expect(area.scrollTop).toBe(0);
    });

    test("на узком экране прокручивается страница, вниз и вверх", () => {
      const page = document.documentElement;
      press("a");
      move(window.innerHeight - 5);
      wait();
      const lowest = page.scrollTop;
      expect(lowest).toBeGreaterThan(0);
      expect(area.scrollTop).toBe(0);
      move(5);
      wait(5);
      expect(page.scrollTop).toBeLessThan(lowest);
    });

    test("нажатие у края без движения страницу не прокручивает", () => {
      handleOf("a").dispatchEvent(pointer("pointerdown", 10, window.innerHeight - 5));
      move(window.innerHeight - 4);
      wait();
      expect(document.documentElement.scrollTop).toBe(0);
    });

    test.each<[string, () => void]>([
      ["отпускания", () => release(window.innerHeight - 5)],
      ["Esc", () => document.dispatchEvent(new KeyboardEvent("keydown", { key: "Escape" }))],
      ["прерванного жеста", () => document.dispatchEvent(pointer("pointercancel", 10, 10))],
    ])("после %s прокрутка прекращается", (_name, finish) => {
      press("a");
      move(window.innerHeight - 5);
      wait();
      finish();
      const stopped = document.documentElement.scrollTop;
      expect(stopped).toBeGreaterThan(0);
      wait();
      expect(document.documentElement.scrollTop).toBe(stopped);
      expect(vi.getTimerCount()).toBe(0);
    });
  });

  test("экран закрыли во время жеста", () => {
    press("a");
    move(110);
    area.remove();
    release(110);
    expect(onDrop).not.toHaveBeenCalled();
    expect(drag.isActive()).toBe(false);
  });
});
