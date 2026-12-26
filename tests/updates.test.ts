import { registerSW } from "virtual:pwa-register";
import { afterEach, beforeEach, expect, test, vi } from "vitest";
import { startUpdates } from "../src/updates";

vi.mock("virtual:pwa-register", () => ({ registerSW: vi.fn() }));

const activate = vi.fn(async () => undefined);
const reload = vi.fn();

beforeEach(() => {
  vi.mocked(registerSW).mockReset().mockReturnValue(activate);
  activate.mockClear();
  reload.mockClear();
});

afterEach(() => {
  Reflect.deleteProperty(navigator, "serviceWorker");
});

/** Браузер, в котором портал уже открывали. `waiting` — загружена ли до открытия страницы новая версия. */
function browserWith({ waiting, controller = {} }: { waiting: boolean; controller?: object | null }): EventTarget {
  const workers = Object.assign(new EventTarget(), {
    controller,
    getRegistration: async () => ({ waiting: waiting ? {} : null }),
  });
  Object.defineProperty(navigator, "serviceWorker", { configurable: true, value: workers });
  return workers;
}

const options = () => vi.mocked(registerSW).mock.calls[0]![0]!;
const versionChanged = () => new Event("controllerchange");

test("версия, загруженная до открытия, включается сразу, и страница перезагружается один раз", async () => {
  const workers = browserWith({ waiting: true });
  await startUpdates(reload);
  options().onNeedRefresh!();
  expect(activate).toHaveBeenCalledOnce();
  workers.dispatchEvent(versionChanged());
  options().onNeedReload!();
  workers.dispatchEvent(versionChanged());
  expect(reload).toHaveBeenCalledOnce();
});

test("если новую версию раньше включила другая вкладка, эта тоже перезагружается", async () => {
  const workers = browserWith({ waiting: true });
  await startUpdates(reload);
  // Плагин не сообщил о новой версии: она уже не ждёт.
  workers.dispatchEvent(versionChanged());
  expect(reload).toHaveBeenCalledOnce();

  reload.mockClear();
  const starting = startUpdates(reload);
  workers.dispatchEvent(versionChanged());
  await starting;
  expect(reload).toHaveBeenCalledOnce();
});

test("версия, загруженная при открытой странице, ждёт следующего открытия и страницу не перезагружает", async () => {
  const workers = browserWith({ waiting: false });
  await startUpdates(reload);
  options().onNeedRefresh!();
  // Новую версию включила вкладка, открытая позже.
  workers.dispatchEvent(versionChanged());
  options().onNeedReload!();
  expect(activate).not.toHaveBeenCalled();
  expect(reload).not.toHaveBeenCalled();
});

test("при первом открытии и в браузере без service worker портал только регистрируется", async () => {
  const workers = browserWith({ waiting: false, controller: null });
  const starting = startUpdates(reload);
  workers.dispatchEvent(versionChanged());
  await starting;
  Reflect.deleteProperty(navigator, "serviceWorker");
  await startUpdates(reload);
  expect(registerSW).toHaveBeenCalledTimes(2);
  expect(reload).not.toHaveBeenCalled();
});
