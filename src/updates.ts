import { registerSW } from "virtual:pwa-register";

/**
 * Регистрирует service worker и включает новую версию портала при следующем открытии. Сам браузер включил бы
 * её, только когда закрыты все вкладки и окна портала, а забытая вкладка может оставаться открытой неделями.
 */
export async function startUpdates(reload: () => void): Promise<void> {
  const workers = navigator.serviceWorker as ServiceWorkerContainer | undefined;
  // Новую версию может включить и другая вкладка, открытая одновременно с этой, поэтому за сменой версии
  // портал следит сам и до первого ожидания: плагин сообщает только о версии, которую включила эта вкладка.
  let replaceable = Boolean(workers?.controller);
  workers?.addEventListener("controllerchange", () => {
    if (replaceable) {
      replaceable = false;
      reload();
    }
  });

  // Версия, загруженная уже при открытой странице, ждёт: на страницу могут смотреть.
  const registration = await workers?.getRegistration();
  const loadedBefore = Boolean(registration?.waiting);
  replaceable &&= loadedBefore;

  const activate = registerSW({
    onNeedRefresh() {
      if (loadedBefore) {
        void activate();
      }
    },
    // Без этого плагин перезагрузил бы страницу сам.
    onNeedReload() {},
  });
}
