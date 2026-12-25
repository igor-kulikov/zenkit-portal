const root = document.querySelector<HTMLElement>("#app");
if (root === null) {
  throw new Error("В index.html нет элемента #app");
}
root.textContent = "Закрытые задачи Zenkit";
