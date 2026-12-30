import type { SaveFailure } from "../loading/priorityStore";
import { PRIORITY_FIELD_NAME } from "../priorities/model";
import type { ZenkitErrorReason } from "../zenkit/errors";

const REJECTED = "Could not get data from Zenkit: the request was rejected";

const texts: Readonly<Record<ZenkitErrorReason, string>> = {
  "key-rejected": "Zenkit did not accept the key",
  forbidden: REJECTED,
  rejected: REJECTED,
  unavailable: "Could not get data from Zenkit: the service is not responding",
  offline: "No internet connection",
  unexpected: "Could not get data from Zenkit: the response format has changed",
};

export const errorText = (reason: ZenkitErrorReason): string => texts[reason];

/** Почему не сохранён порядок задач: contracts/web-ui.md экрана приоритетов, раздел «Сбой сохранения». */
export function saveErrorText({ reason, listName, titles }: SaveFailure): string {
  switch (reason) {
    case "forbidden":
      return `Zenkit does not allow changes to the list “${listName}”, so its tasks cannot be prioritized`;
    case "wrong-type":
      return `In the list “${listName}”, the field “${PRIORITY_FIELD_NAME}” is not a number field. Rename it or make it a number field in Zenkit`;
    case "gone":
      return `The task “${titles[0] ?? ""}” was completed, deleted, or moved to another list`;
    case "offline":
      return "Order not saved: no internet connection";
    case "unavailable":
      return "Order not saved: Zenkit is not responding";
    case "rejected":
    case "key-rejected":
      return "Order not saved: Zenkit rejected the request";
    case "unexpected":
      return "Order not saved: the Zenkit response format has changed";
  }
}
