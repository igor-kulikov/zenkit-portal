import { registerSW } from "virtual:pwa-register";
import { startApp } from "./ui/app";

const root = document.querySelector<HTMLElement>("#app");
if (root === null) {
  throw new Error("В index.html нет элемента #app");
}
startApp({ root, fetch, clock: Date.now });
// Новая версия загружается в фоне и включается, когда портал откроют в следующий раз.
registerSW();
