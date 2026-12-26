import type { PluginOption } from "vite";
import { VitePWA } from "vite-plugin-pwa";

/** Цвет фона светлой темы из `src/style.css`. Манифест не умеет выбирать цвет по теме устройства. */
const BACKGROUND = "#f5f6f8";

/**
 * Создаёт манифест и service worker, который хранит только файлы портала. Правил для Zenkit здесь быть
 * не должно: ответы содержат личные данные.
 */
export function pwaPlugin(): PluginOption {
  return VitePWA({
    // Новая версия ждёт следующего открытия и не перезагружает страницу, пока на неё смотрят.
    registerType: "prompt",
    // Service worker регистрирует src/main.ts: встроенный в HTML скрипт запретила бы политика CSP.
    injectRegister: false,
    includeAssets: ["icon.svg"],
    manifest: {
      name: "Закрытые задачи Zenkit",
      short_name: "Закрытые задачи",
      lang: "ru",
      display: "standalone",
      start_url: "./",
      scope: "./",
      background_color: BACKGROUND,
      theme_color: BACKGROUND,
      icons: [
        { src: "icon-192.png", sizes: "192x192", type: "image/png" },
        { src: "icon-512.png", sizes: "512x512", type: "image/png" },
        { src: "icon-maskable-512.png", sizes: "512x512", type: "image/png", purpose: "maskable" },
      ],
    },
  });
}
