import { startApp } from "./ui/app";
import { startUpdates } from "./updates";

const root = document.querySelector<HTMLElement>("#app");
if (root === null) {
  throw new Error("В index.html нет элемента #app");
}
startApp({ root, fetch, clock: Date.now });
void startUpdates(() => location.reload());
