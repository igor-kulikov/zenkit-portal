/**
 * Причина сбоя при обращении к Zenkit:
 * - `key-rejected` — 401 или 403 на `GET /users/me`;
 * - `rejected` — другой ответ 4xx, в том числе 401 и 403 на остальные запросы;
 * - `unavailable` — 429 или 5xx после повторов, сбой `fetch`, истекло время ожидания;
 * - `offline` — сбой `fetch` без интернета;
 * - `unexpected` — нет обязательного поля или тело ответа не JSON.
 */
export type ZenkitErrorReason = "key-rejected" | "rejected" | "unavailable" | "offline" | "unexpected";

/** В `message` нельзя передавать ключ, заголовки запроса и содержимое ответа. */
export class ZenkitError extends Error {
  readonly reason: ZenkitErrorReason;

  constructor(reason: ZenkitErrorReason, message: string) {
    super(message);
    this.name = "ZenkitError";
    this.reason = reason;
  }
}
