import type { ZenkitErrorReason } from "../zenkit/errors";

const REJECTED = "Не удалось получить данные из Zenkit: запрос отклонён";

const texts: Readonly<Record<ZenkitErrorReason, string>> = {
  "key-rejected": "Zenkit не принял ключ",
  forbidden: REJECTED,
  rejected: REJECTED,
  unavailable: "Не удалось получить данные из Zenkit: сервис не отвечает",
  offline: "Нет соединения с интернетом",
  unexpected: "Не удалось получить данные из Zenkit: формат ответа изменился",
};

export const errorText = (reason: ZenkitErrorReason): string => texts[reason];
