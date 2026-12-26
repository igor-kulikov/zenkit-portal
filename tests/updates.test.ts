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

/** Браузер, в котором до открытия страницы уже была (или не была) загруженная новая версия. */
function browserWith(registration: { waiting: object | null } | undefined): void {
  Object.defineProperty(navigator, "serviceWorker", {
    configurable: true,
    value: { getRegistration: async () => registration },
  });
}

const options = () => vi.mocked(registerSW).mock.calls[0]![0]!;

test("версия, загруженная до открытия, включается сразу, даже если портал открыт в другой вкладке", async () => {
  browserWith({ waiting: {} });
  await startUpdates(reload);
  options().onNeedRefresh!();
  expect(activate).toHaveBeenCalledOnce();
  options().onNeedReload!();
  expect(reload).toHaveBeenCalledOnce();
});

test("версия, загруженная при открытой странице, ждёт следующего открытия и страницу не перезагружает", async () => {
  browserWith({ waiting: null });
  await startUpdates(reload);
  options().onNeedRefresh!();
  // Новую версию включила другая вкладка.
  options().onNeedReload!();
  expect(activate).not.toHaveBeenCalled();
  expect(reload).not.toHaveBeenCalled();
});

test("при первом открытии и в браузере без service worker портал просто регистрируется", async () => {
  browserWith(undefined);
  await startUpdates(reload);
  Reflect.deleteProperty(navigator, "serviceWorker");
  await startUpdates(reload);
  expect(registerSW).toHaveBeenCalledTimes(2);
});
