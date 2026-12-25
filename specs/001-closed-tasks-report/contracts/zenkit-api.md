# Contract: запросы портала к Zenkit

Здесь перечислены все запросы, которые порталу разрешено отправлять в Zenkit, и поля ответов, на которые он опирается. Документ для разработчика HTTP-клиента портала. Всё ниже получено из ответов API 2026-12-25; официальная документация не прочитана, причина указана в [research.md](../research.md).

## Общие правила

- Адрес: `https://base.zenkit.com/api/v1`.
- Ключ передаётся в заголовке `Zenkit-API-Key`. В журнал и сообщения об ошибках заголовок не попадает.
- Запрос, которого нет в таблице ниже, клиент отклоняет до отправки (FR-011).
- Запросы отправляет браузер через `fetch` с `credentials: "omit"` и `cache: "no-store"`: cookie не передаются, ответы в кэше браузера не остаются. Переадресация запрещена (`redirect: "error"`): иначе ключ ушёл бы по адресу, которого нет в таблице ниже.
- Одновременно выполняется не больше 6 запросов. Время ожидания ответа — 30 секунд.
- При ответе 429 или 5xx клиент повторяет запрос до 2 раз: первый раз через 1 секунду, второй — через 3. Заголовок `Retry-After` не используется, потому что Zenkit не открывает его скриптам браузера.
- Неизвестные поля и типы событий пропускаются без ошибки.

## Разрешённые запросы

| Запрос | Что возвращает |
|---|---|
| `GET /users/me` | код 200, если ключ верный, и 401, если нет. Тело не читать: в нём есть сам ключ |
| `GET /users/me/workspacesWithLists` | массив папок; списки папки — в поле `lists`. С неверным ключом — код 200 и пустой массив, поэтому без проверки через `/users/me` этому ответу верить нельзя |
| `GET /lists/{listId}/elements` | поля списка, среди них этап задачи |
| `POST /lists/{listId}/entries/filter` | массив текущих задач списка; данные не меняет |
| `GET /workspaces/{folderId}/activities?limit={limit}&skip={skip}` | лента папки, от новых событий к старым. Для отчёта `limit` = 20 на первой странице и 200 на следующих, для всей истории — 500 |

### Папки и списки

Порталу нужны списки с `resourceType` = `taskList` и `deprecated_at` = `null`. У папки используются `id` и `name`, у списка — `id`, `shortId` и `name`.

### Этап задачи

Этап — элемент ответа с `resourceRole` = `stage`. Его значения лежат в `elementData.predefinedCategories`; закрытому состоянию соответствует значение с `resourceRole` = `done`. Сравнивать нужно роль, а не название.

### Текущие задачи

Тело запроса:

```json
{ "filter": {}, "limit": 500, "skip": 0, "allowDeprecated": false }
```

Следующая страница запрашивается с `skip`, увеличенным на число полученных задач, пока не придёт пустой массив.

| Поле ответа | Значение |
|---|---|
| `shortId`, `listId` | идентификаторы задачи и списка |
| `displayString` | название задачи |
| `<uuid поля этапа>_categories` | массив `id` выбранных этапов |
| `checklists[].uuid` | идентификатор чек-листа |
| `checklists[].items[]` | подзадачи: `text` и `checked` |

### События

В ответе есть `activities` и `thereAreMoreResults`. Для следующей страницы `skip` увеличивается на число полученных событий. Загрузка прекращается, когда `thereAreMoreResults` = `false` или время последнего события на странице раньше начала нужного периода.

Общие поля события: `id`, `type`, `created_at` (UTC), `listId`, `listEntryShortId` (задача), `changedData`.

| `type` | Условие и поля в `changedData` | Вид события в [data-model.md](../data-model.md) |
|---|---|---|
| 2 | `categories.valueFromIsDone` = `false`, `categories.valueToIsDone` = `true` | `TaskClosed` |
| 2 | `categories.valueFromIsDone` = `true`, `categories.valueToIsDone` = `false` | `TaskReopened` |
| 34 | `checklist.uuid`, `checklistItem.text` | `SubtaskClosed` |
| 35 | `checklist.uuid`, `checklistItem.text` | `SubtaskReopened` |
| 33 | `checklist.uuid`, `from.text`, `to.text` | `SubtaskRenamed` |
| 36 | `checklist.uuid`, `checklistItem.text` | `SubtaskRemoved` |
| 3 | `listEntryTo.shortId`, `listTo.shortId`; если `changedData` = `null`, событие пропускается | `TaskMoved` |

Официального описания типов нет. Значения выведены по полям событий и сверены с текущим состоянием задач; например, все 386 подзадач, у которых последнее событие имеет тип 36, в чек-листах действительно отсутствуют.

Событие выбирается по `type`, затем проверяется условие. Событие пропускается без ошибки, если у него нет `listEntryShortId`, `listId` = `null`, `changedData` = `null` или нет полей из таблицы. Такие события в данных есть: например, `categories` у типа 2 бывает пустым массивом. Если до закрытия этап у задачи не был выбран, Zenkit присылает `valueFromIsDone` = `false`: так было у всех 62 таких закрытий в истории на 2026-12-25.

## Форма ответов

Примеры показывают вложенность и типы; значения вымышлены, лишние поля опущены.

`GET /users/me/workspacesWithLists`:

```json
[{ "id": 1, "name": "Папка", "lists": [
  { "id": 10, "shortId": "abc", "name": "Список", "resourceType": "taskList", "deprecated_at": null }
] }]
```

`GET /lists/{listId}/elements`:

```json
[{ "id": 100, "uuid": "stage-uuid", "resourceRole": "stage", "elementData": {
  "predefinedCategories": [
    { "id": 1000, "resourceRole": "todo" }, { "id": 1001, "resourceRole": "done" }, { "id": 1002, "resourceRole": null }
  ] } }]
```

`POST /lists/{listId}/entries/filter`:

```json
[{ "shortId": "task1", "listId": 10, "displayString": "Задача", "stage-uuid_categories": [1001],
   "checklists": [{ "uuid": "checklist-uuid", "items": [{ "text": "Подзадача", "checked": true }] }] }]
```

`GET /workspaces/{folderId}/activities`:

```json
{ "thereAreMoreResults": false, "activities": [
  { "id": 500, "type": 34, "created_at": "2026-12-25T19:44:05.429Z", "listId": 10, "listEntryShortId": "task1",
    "changedData": { "checklist": { "uuid": "checklist-uuid" }, "checklistItem": { "text": "Подзадача" } } },
  { "id": 499, "type": 2, "created_at": "2026-12-25T19:40:00.000Z", "listId": 10, "listEntryShortId": "task1",
    "changedData": { "categories": { "valueFromIsDone": false, "valueToIsDone": true } } },
  { "id": 498, "type": 3, "created_at": "2026-12-25T19:30:00.000Z", "listId": 11, "listEntryShortId": "task0",
    "changedData": { "listEntryTo": { "shortId": "task1" }, "listTo": { "shortId": "abc" } } }
] }
```

В проверке 2026-12-25 все поля из примеров, кроме полей событий, были во всех ответах. Поэтому их отсутствие портал считает неожиданным ответом. Массивы `lists`, `checklists`, `items` и `<uuid поля этапа>_categories` могут быть пустыми; задача с пустым этапом считается открытой. У события обязательны только `id`, `type` и `created_at`.

## Ошибки

Сбой запроса, относящегося к одному списку или папке, делает отчёт неполным. Сбой перечня папок или всех лент означает ошибку всей загрузки.

| Ответ Zenkit | Как портал его трактует |
|---|---|
| Нет обязательного поля или тело не является JSON | неожиданный ответ: соответствующий список или папка не загружены, а если это перечень папок — ошибка всей загрузки |
| 401 или 403 на `GET /users/me` | ключ не принят: ошибка всей загрузки, портал просит ввести ключ заново |
| Другой сбой `GET /users/me` | ошибка всей загрузки, причина — по остальным строкам таблицы |
| Другая ошибка 4xx | соответствующий список или папка не загружены |
| 429 или 5xx после повторов, нет соединения, истекло время ожидания | соответствующий список или папка не загружены; если это перечень папок — Zenkit недоступен |
