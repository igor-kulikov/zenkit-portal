const STORAGE_NAME = "zenkit-portal.api-key";

/** Возвращает `null`, если ключ на устройстве не сохранён. */
export function loadKey(): string | null {
  return localStorage.getItem(STORAGE_NAME)?.trim() || null;
}

export function saveKey(key: string): void {
  localStorage.setItem(STORAGE_NAME, key.trim());
}

export function deleteKey(): void {
  localStorage.removeItem(STORAGE_NAME);
}

/** Вызывает `listener`, когда ключ сохранили или удалили в другой вкладке. */
export function onKeyChange(listener: () => void): void {
  window.addEventListener("storage", (event) => {
    // `null` означает, что хранилище очищено целиком.
    if (event.key === STORAGE_NAME || event.key === null) {
      listener();
    }
  });
}
