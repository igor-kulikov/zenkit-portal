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
