import type { SaveFailure } from "../loading/priorityStore";
import { PRIORITY_FIELD_NAME } from "../priorities/model";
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

/** Почему не сохранён порядок задач: contracts/web-ui.md экрана приоритетов, раздел «Сбой сохранения». */
export function saveErrorText({ reason, listName, titles }: SaveFailure): string {
  switch (reason) {
    case "forbidden":
      return `Zenkit не разрешает изменять список «${listName}», поэтому задать приоритет его задачам нельзя`;
    case "wrong-type":
      return `В списке «${listName}» поле «${PRIORITY_FIELD_NAME}» не числовое. Переименуйте его или сделайте числовым в Zenkit`;
    case "gone":
      return `Задачу «${titles[0] ?? ""}» закрыли, удалили или перенесли в другой список`;
    case "offline":
      return "Порядок не сохранён: нет соединения с интернетом";
    case "unavailable":
      return "Порядок не сохранён: Zenkit не отвечает";
    case "rejected":
    case "key-rejected":
      return "Порядок не сохранён: Zenkit отклонил запрос";
    case "unexpected":
      return "Порядок не сохранён: формат ответа Zenkit изменился";
  }
}
