import { registerSW } from "virtual:pwa-register";

/**
 * Регистрирует service worker и включает новую версию портала при следующем открытии. Сам браузер включил бы
 * её, только когда закрыты все вкладки и окна портала, а забытая вкладка может оставаться открытой неделями.
 */
export async function startUpdates(reload: () => void): Promise<void> {
  // Версия, загруженная уже при открытой странице, ждёт: на страницу могут смотреть.
  const registration = await navigator.serviceWorker?.getRegistration();
  const loadedBefore = Boolean(registration?.waiting);
  const activate = registerSW({
    onNeedRefresh() {
      if (loadedBefore) {
        void activate();
      }
    },
    onNeedReload() {
      if (loadedBefore) {
        reload();
      }
    },
  });
}
