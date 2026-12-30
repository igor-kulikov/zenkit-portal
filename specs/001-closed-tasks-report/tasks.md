# Tasks: Отчёт о закрытых задачах Zenkit To Do за дату

**Input**: Design documents from `/specs/001-closed-tasks-report/`

**Prerequisites**: [plan.md](./plan.md), [spec.md](./spec.md), [research.md](./research.md), [data-model.md](./data-model.md), [contracts/zenkit-api.md](./contracts/zenkit-api.md), [contracts/web-ui.md](./contracts/web-ui.md), [quickstart.md](./quickstart.md)

Список работ для исполнителя (разработчика или агента), который прочитал документы выше. Правила и тексты из них здесь не повторяются: задача называет документ и раздел.

**Tests**: входят в список, потому что их требует plan.md, раздел «Что обязательно покрыть тестами». Тест и проверяемый им код — одна задача: сначала пишется тест, затем код, пока тест не пройдёт.

## Format: `[ID] [P?] [Story] Description`

- **[P]**: задача не зависит от незаконченных задач своей фазы и не меняет общих с ними файлов, поэтому её можно делать в любой момент фазы. Один исполнитель делает остальные задачи по порядку номеров; если исполнителей несколько, порядок задаёт раздел «Dependencies & Execution Order».
- **[US1], [US2], [US3]**: номер пользовательской истории из spec.md.
- **Вручную**: действие выполняет владелец портала. Все остальные задачи выполняет исполнитель.

Задача с кодом, начиная с T003, закончена, когда `npm run typecheck`, `npm test` и `npm run test:build` завершаются без ошибок и изменения закоммичены в ветку `001-closed-tasks-report`. Скрипты описаны в T001.

---

## Phase 1: Setup (Shared Infrastructure)

**Purpose**: пустая страница, которая собирается, проверяется и открывается.

- [X] T001 Создать `package.json` (`private: true`, `type: module`) и `package-lock.json`: в `devDependencies` версии из research.md, раздел «TypeScript и Vite, без библиотек во время работы», и `@types/node` 24; диапазоны версий с `^`, точные версии фиксирует `package-lock.json`; `dependencies` пустой. Скрипты: `dev`, `build`, `preview`, `typecheck` (`tsc --noEmit`), `test` (`vitest run`), `test:build` (`vite build`, затем `vitest run --config vitest.build.config.ts`), `check:live` (`vitest run --config vitest.live.config.ts`), `dev:fake` (`vite --config vite.fake.config.ts`)
- [X] T002 [P] Добавить строки `node_modules/` и `dist/` в `.gitignore`, не меняя существующие
- [X] T003 Создать `tsconfig.json` (`strict`, `noUncheckedIndexedAccess`), `vite.config.ts` (`base: "./"`; для тестов — каталог `tests/` без `tests/live/` и `tests/build/`, окружение jsdom, часовой пояс `Europe/Berlin` через `process.env.TZ`), `vitest.build.config.ts` (только `tests/build/`, окружение node), `index.html` (`lang="ru"`, `viewport`), `src/main.ts`, `src/style.css`, `tests/smoke.test.ts` (в тестах действует зона `Europe/Berlin`) и `tests/build/dist.test.ts` (пути к файлам в `dist/index.html` относительные)

**Checkpoint**: `npm run preview` после `npm run build` открывает страницу на `http://localhost:4173/`.

---

## Phase 2: Foundational (Blocking Prerequisites)

**Purpose**: модель данных, доступ к Zenkit только на чтение и хранение ключа. Без этого нельзя начинать ни одну историю.

- [X] T004 [P] Создать `src/report/model.ts`: типы `TaskList`, `Task`, `Checklist`, `Subtask` с полями из data-model.md, раздел «Данные из Zenkit»; `HistoryEvent` — объединение семи видов из раздела «HistoryEvent» с полем `kind`; типы `DayReport`, `ListSection`, `TaskEntry`, `SubtaskEntry`, `UndatedItem` из раздела «Результат». Идентификаторы `id`, `listId`, `folderId` — `number`, моменты времени — `number` (миллисекунды UTC), `closedAt` — `number | null`. Все поля `readonly`
- [X] T005 [P] Создать `src/zenkit/errors.ts` с классом `ZenkitError` и полем `reason`. Значения: `key-rejected` — 401 или 403 на `GET /users/me`; `rejected` — другой ответ 4xx, в том числе 401 и 403 на остальные запросы; `unavailable` — 429 или 5xx после повторов, сбой `fetch`, истекло время ожидания; `offline` — сбой `fetch` при `navigator.onLine` = `false`; `unexpected` — нет обязательного поля или тело не JSON. Текст ошибки не содержит ключ и заголовки запроса
- [X] T006 Создать `tests/zenkit/http.test.ts` и `src/zenkit/http.ts` с функцией `createHttp({ apiKey, fetch, sleep })`, которая возвращает `get(path)` и `post(path, body)` (разобранный JSON как `Promise<unknown>`) и `checkKey()` (`Promise<void>`); все три при сбое бросают `ZenkitError`. Поведение — contracts/zenkit-api.md, разделы «Общие правила», «Разрешённые запросы» и «Ошибки». Проверить: заголовок `Zenkit-API-Key`, `credentials` и `cache`; запрос не из белого списка отклоняется без вызова `fetch`; повторы через 1 и 3 секунды для 429 и 5xx; 4xx не повторяется; одновременно идёт не больше 6 запросов, минутный лимит соблюдается (очередь запросов — `src/zenkit/scheduler.ts`); `checkKey()` не читает тело ответа; ключа нет ни в ошибке, ни в консоли
- [X] T007 [P] Создать `tests/storage/keyStore.test.ts` и `src/storage/keyStore.ts` с функциями `loadKey()`, `saveKey(key)` и `deleteKey()`: `localStorage`, имя записи `zenkit-portal.api-key`, пробелы и переводы строк по краям отбрасываются
- [X] T008 Создать `tests/build/csp.test.ts` (проверяет `dist/index.html`) и `build/cspPlugin.ts` — плагин Vite, который при сборке добавляет в `index.html` тег `<meta http-equiv="Content-Security-Policy">` со значением `default-src 'self'; connect-src 'self' https://base.zenkit.com; object-src 'none'; base-uri 'none'; form-action 'none'`; подключить в `vite.config.ts`. В режиме `dev` тег не добавляется, потому что мешает обновлению страницы на лету
- [X] T009 Провести ревью фаз 1–2: вызвать скилл Claude Code `/speckit-my-review-gate` (установлен у владельца в `~/.claude-home/skills/`); он сам находит непроверенные коммиты ветки. Исполнитель проверяет каждое замечание по коду и документам и исправляет верные. Задача закончена, когда решение принято по каждому

**Checkpoint**: клиент отправляет только разрешённые запросы, страница соединяется только с Zenkit и своим адресом.

---

## Phase 3: User Story 1 - Что я закрыл за выбранный день (Priority: P1) 🎯 MVP

**Goal**: пользователь вводит ключ, выбирает дату и видит все закрытые в этот день задачи и подзадачи по спискам, а также элементы без даты закрытия.

**Independent Test**: открыть отчёт за день, закрытия которого известны, и сверить состав и время. Кнопки соседних дней и количество закрытого добавляет история 2.

### Правила отчёта

- [X] T010 [US1] Создать `tests/report/closingTable.test.ts` и `src/report/closingTable.ts` с функциями `replay(events)` и `reconcile(table, tasks)`: шаги 3 и 5 из data-model.md, раздел «Как строится отчёт за день». Проверить: повторное открытие; повторное закрытие; переименование; перенос и два переноса подряд; удалённые задача и подзадача; две подзадачи с одинаковым текстом, в том числе оба примера из раздела «Одинаковые тексты в одном чек-листе»; одинаковое время событий; событие открытия без закрытия в загруженном периоде
- [X] T011 [P] [US1] Создать `tests/report/dayBounds.test.ts` и `src/report/dayBounds.ts` с функцией `dayBounds(date: string): { start: number; end: number }` (шаг 1 того же раздела) и `parseDate(text): string | null`, которая возвращает ту же строку `ГГГГ-ММ-ДД` или `null`, если формат неверный или даты не существует. Проверить: 2026-03-29 длится 23 часа, 2026-10-25 — 25 часов; `2026-02-30` и `24.12.2026` не принимаются
- [X] T012 [US1] Создать `tests/report/dayReport.test.ts` и `src/report/dayReport.ts` с функцией `buildDayReport({ date, bounds, lists, tasks, events, loadedAt, failedLists }): DayReport`: шаги 6 и 7 того же раздела, порядок и количество из раздела «DayReport». Проверить: сценарии приёмки истории 1 из spec.md; закрытие ровно в 00:00 относится к начавшемуся дню; из двух подзадач с одинаковым текстом, закрытых в разные дни, в каждый день попадает одна; задачи-заголовки не входят в количество
- [X] T013 [US1] Создать `tests/report/undated.test.ts` и `src/report/undated.ts` с функцией `findUndated({ lists, tasks, events }): UndatedItem[]` по data-model.md, раздел «Как находятся элементы без даты». Проверить: задача и подзадача, созданные закрытыми; закрытая подзадача копии; из двух закрытых подзадач с одинаковым текстом время известно у одной — в результате одна

### Данные из Zenkit

- [X] T014 [P] [US1] Создать вымышленные ответы Zenkit в `tests/fixtures/` (`folders.json`, `elements.json`, `entries.json`, `activities-page1.json`, `activities-page2.json`) по contracts/zenkit-api.md, раздел «Форма ответов»: все семь видов событий, неизвестный тип, событие без `listEntryShortId`, событие с `changedData: null`, событие типа 2 с `categories: []`, одно и то же событие на обеих страницах. Данные настоящей учётной записи не использовать
- [X] T015 [US1] Создать `tests/zenkit/parse.test.ts` и `src/zenkit/parse.ts` с функциями `parseFolders`, `parseStage`, `parseTasks`, `parseEvent` (возвращает `null` для пропускаемых событий) и `parseFeedPage`. Каждая принимает `unknown`, проверяет обязательные поля и бросает `ZenkitError` с причиной `unexpected`. Правила — contracts/zenkit-api.md, разделы «Папки и списки», «Этап задачи», «События» и «Форма ответов»; закрытость определяется по роли `done`, а не по названию
- [X] T016 [US1] Создать `tests/zenkit/api.test.ts` и `src/zenkit/api.ts` с функцией `createApi(http)`, которая возвращает `checkKey()`, `folders()`, `tasks(listId)` (сама запрашивает поля списка), `eventsSince(folderId, since)` и `allEvents(folderId)`. Проверить: размеры страниц ленты 20, 200 и 500; страницы задач по 250 до неполной страницы; остановка ленты по `thereAreMoreResults` и по времени; удаление повторов по `id`
- [X] T017 [US1] Создать `tests/loading/load.test.ts` и `src/loading/load.ts` с функциями `loadSince(api, since, now)` для отчёта и `loadAll(api, now)` для элементов без даты; обе возвращают `Snapshot`: `lists`, `events`, `tasks`, `failedLists` (названия списков), `since` (`null` у `loadAll`), `loadedAt`. Если не загрузилась ни одна лента, бросается ошибка первой из них по порядку папок. Проверить: при `key-rejected` загрузка заканчивается ошибкой, даже если перечень папок пришёл пустым с кодом 200; `loadSince` загружает задачи только затронутых списков и списков, в которые перенесли задачи; состояния из data-model.md, раздел «Состояния загрузки отчёта за день», причём сбой ленты добавляет в `failedLists` все списки папки (если их нет — саму папку), а сбой полей или задач — один список
- [X] T018 [US1] Создать `tests/loading/cache.test.ts` и `src/loading/cache.ts` с функцией `createCache({ day, history }, clock)`, где `day` и `history` — клиенты для отчёта и для всей истории; она возвращает `since(start)`, `all()` и `clear()`, по research.md, раздел «Без базы данных, с кэшем в памяти на 5 минут». Проверить: срок 5 минут считается от `loadedAt`; для более позднего дня хватает загруженных данных, для более раннего идёт новая загрузка; данные `all()` подходят для любого дня; неполные данные и ошибки не сохраняются; одновременные одинаковые запросы вызывают одну загрузку; загрузка, начатая до `clear()`, в кэш не попадает
- [X] T019 [US1] Создать `vitest.live.config.ts` и `tests/live/live.test.ts`: ключ читается из `../.zenkit-portal/api-key.txt` относительно корня репозитория, модули T010–T018 работают с настоящим Zenkit. Выводятся только числа: время загрузки, количество закрытого сегодня, количество элементов без даты, число незагруженных списков. Запустить `npm run check:live` и проверить: загрузка за сегодня короче 10 секунд; в обоих режимах нет незагруженных списков; количество элементов без даты отличается не больше чем на 5 % от 84 задач и 531 подзадачи, посчитанных 2026-12-25 (research.md, раздел «У части закрытых элементов даты нет»). Если разница больше, выяснить, изменились ли данные в Zenkit или ошибается код; ошибку исправить с тестом. Числа записать в `specs/001-closed-tasks-report/research.md`, новый раздел «Проверка готового портала»

### Экраны

- [X] T020 [P] [US1] Создать `tests/ui/plurals.test.ts` и `src/ui/plurals.ts` с функциями `tasksText(n)` и `subtasksText(n)`: «1 задача», «2 задачи», «5 задач», «11 задач», «21 задача», «0 подзадач»
- [X] T021 [US1] Создать `tests/ui/route.test.ts` и `src/ui/route.ts` с функциями `parseRoute(search, today)` и `routeUrl(route)`: четыре адреса, неизвестный `view` и две ошибки даты из contracts/web-ui.md; дату разбирает `parseDate` из T011
- [X] T022 [US1] Создать `tests/ui/keyView.test.ts` и `src/ui/keyView.ts` по contracts/web-ui.md, раздел «Экран ключа»: все действия из таблицы. Проверить, что сохранённого ключа нет в HTML страницы
- [X] T023 [US1] Создать `tests/ui/reportView.test.ts` и `src/ui/reportView.ts` по contracts/web-ui.md, раздел «Экран отчёта»: поле даты и кнопка «Сегодня» из пункта 1, дата с днём недели из пункта 2, пункты 3–6, таблица состояний и состояние загрузки из раздела «Общие правила»; тексты раздела «Ошибки» — в `src/ui/errorText.ts`. Проверить каждое состояние и вывод `<img onerror>` в названии задачи как текста
- [X] T024 [US1] Создать `tests/ui/undatedView.test.ts` и `src/ui/undatedView.ts` по contracts/web-ui.md, раздел «Экран элементов без даты»
- [X] T025 [US1] Создать `tests/ui/app.test.ts` и `src/ui/app.ts` с функцией `startApp({ root, fetch, clock })`, подключить в `src/main.ts`: переходы между экранами через `history.pushState`, «Назад» и «Вперёд», экран ключа без сохранённого ключа, возврат на запрошенный экран, «Обновить» и «Повторить», смена суток при возврате на экран (`visibilitychange`). Проверить, что результат прежней загрузки не заменяет экран выбранного позже дня
- [X] T026 [US1] Оформить экраны в `src/style.css` по contracts/web-ui.md, раздел «Общие правила». Создать `vite.fake.config.ts`, `tests/fake/index.html` и `tests/fake/main.ts`, где `startApp` получает `fetch` с ответами из `tests/fixtures/`; в `dist/` эта страница не входит. Через `npm run dev:fake` просмотреть все экраны в Chrome с шириной 360 и 1280 точек в светлой и тёмной теме и исправить найденное. Затем в собранном портале (`npm run preview`) сохранить ключ `wrong`: виден текст «Zenkit не принял ключ», в консоли нет ошибок CSP
- [X] T027 [US1] Провести ревью фазы 3 так же, как в T009: `/speckit-my-review-gate`

**Checkpoint**: MVP готов, на компьютере отчётом за любой день можно пользоваться.

---

## Phase 4: User Story 2 - Просмотр соседних дней (Priority: P2)

**Goal**: переход между днями одним действием и количество закрытого за день.

**Independent Test**: открыть отчёт за сегодня, перейти на два дня назад и вернуться; на каждом шаге сверить дату, состав и оба количества.

- [X] T028 [US2] Добавить кнопки «Предыдущий день» и «Следующий день» в `src/ui/reportView.ts` по contracts/web-ui.md, раздел «Экран отчёта», пункт 1; сначала дополнить `tests/ui/reportView.test.ts`: верные даты на границе месяца, года и перехода на летнее время, отключённая кнопка для сегодняшней даты
- [X] T029 [US2] Добавить строку «Закрыто» в `src/ui/reportView.ts` по пункту 2 того же раздела; сначала дополнить `tests/ui/reportView.test.ts`: «Закрыто: 3 задачи и 5 подзадач», «Закрыто: 3 задачи и 0 подзадач», строки нет при загрузке, ошибке и пустом дне
- [X] T030 [US2] Провести ревью фазы 4 так же, как в T009: `/speckit-my-review-gate`

**Checkpoint**: истории 1 и 2 работают на компьютере.

---

## Phase 5: User Story 3 - Портал на телефоне (Priority: P3)

**Goal**: портал устанавливается на Android с иконкой и работает при выключенном компьютере.

**Independent Test**: выключить компьютер, открыть портал с иконки на телефоне и сверить отчёт за сегодня с Zenkit To Do.

- [X] T031 [P] [US3] Создать иконки `public/icon-192.png`, `public/icon-512.png`, `public/icon-maskable-512.png` и исходник `public/icon.svg`: белая галочка на синем фоне, без логотипа Zenkit. PNG получить из SVG через `npx @vite-pwa/assets-generator`, не добавляя пакет в `package.json`
- [X] T032 [US3] Подключить `vite-plugin-pwa` в `vite.config.ts` по contracts/web-ui.md, раздел «Установка и работа без интернета»; `src/main.ts` регистрирует service worker через модуль плагина `virtual:pwa-register`, потому что встроенный в HTML скрипт запретит CSP. Создать `tests/build/pwa.test.ts`: в `dist/` есть манифест с нужными полями, а правил кэширования для `base.zenkit.com` в service worker нет
- [X] T033 [US3] Проверить собранный портал в Chrome на компьютере: манифест без ошибок, установка доступна, без сети страница открывается и показывает «Нет соединения с интернетом». Чтобы не вводить настоящий ключ, записать в `localStorage` через DevTools строку `test` под именем `zenkit-portal.api-key`. Расхождение исправить вместе с тестом
- [X] T034 [US3] Вручную: подтвердить GitHub Pages и публичный репозиторий или выбрать другой хостинг (research.md, раздел «Публикация на GitHub Pages») и сообщить решение исполнителю. Для GitHub Pages — создать репозиторий на GitHub, включить в его настройках Pages с источником «GitHub Actions» и разрешить исполнителю отправить туда код. До этого решения исполнитель ничего не публикует
- [X] T035 [US3] Если выбран GitHub Pages, создать `.github/workflows/pages.yml`: проверка типов, `npm test`, `npm run test:build` и публикация `dist/`. Запуск только вручную (`workflow_dispatch`); права — `contents: read`, `pages: write`, `id-token: write`. Для другого хостинга вместо этого файла описать публикацию `dist/` в `README.md`
- [X] T036 [US3] Провести ревью фазы 5 так же, как в T009: `/speckit-my-review-gate`. Дополнительно проверить, что ключа нет в истории git и в `dist/` (поиск печатает только число совпадений), а в `tests/fixtures/` и документах нет названий списков и задач из учётной записи: сравнить с ответами Zenkit скриптом, который тоже печатает только число
- [X] T037 [US3] С разрешения владельца слить ветку в `master` (GitHub запускает `workflow_dispatch` только для файлов основной ветки), отправить код и опубликовать портал. Создать `README.md` с адресом портала. Проверить, что без ключа по этому адресу виден только экран ключа

**Checkpoint**: портал открывается по адресу с HTTPS, его можно установить на телефон.

---

## Phase 6: Polish & Cross-Cutting Concerns

**Purpose**: проверить портал целиком.

- [X] T038 [P] Дополнить `README.md`: что делает портал, ссылка на `specs/001-closed-tasks-report/quickstart.md`, где хранится ключ и как его удалить
- [X] T039 Вручную: выполнить проверки 1–13 из `specs/001-closed-tasks-report/quickstart.md`, раздел «Проверка отчёта». О расхождениях сообщить исполнителю **Принято владельцем 2026-12-30 без фактической проверки.**
- [X] T040 Вручную: в течение дня записывать всё закрытое и вечером сравнить запись с отчётом (SC-001). Дату и результат добавить строкой в `specs/001-closed-tasks-report/checklists/requirements.md`, раздел «Notes»; о расхождениях сообщить исполнителю **Принято владельцем 2026-12-30 без фактической проверки.**

---

## Dependencies & Execution Order

### Phase Dependencies

- Фазы выполняются по порядку. Фаза 4 дополняет экран отчёта из фазы 3, фаза 5 делает устанавливаемым всё, что готово к этому моменту.
- Реализация закончена после T038. Портал принят после T039 и T040.

### Зависимости внутри фаз

- **Фаза 1**: T001 → T003.
- **Фаза 2**: T005 → T006; все → T009.
- **Фаза 3, правила отчёта**: T010 и T011 → T012 → T013.
- **Фаза 3, данные**: T014 → T015 → T016 → T017 → T018; T012, T013 и T018 → T019.
- **Фаза 3, экраны**: T011 → T021; T020 → T024; T018, T021, T022, T023 и T024 → T025 → T026 → T027.
- **Фаза 5**: T031 → T032 → T033 → T034 → T035 → T036 → T037.

---

## Parallel Example: User Story 1

Две цепочки не зависят друг от друга и сходятся на T019:

```text
Правила отчёта:     T010, T011 → T012, T013
Данные из Zenkit:   T014 → T015 → T016 → T017 → T018
```

Если их делают два исполнителя одновременно, каждому нужны своя рабочая копия (`git worktree`) и своя временная ветка от `001-closed-tasks-report`: в общей копии незаконченный код одного ломает проверку другому. Обе ветки сливаются в `001-closed-tasks-report` до T019.

---

## Implementation Strategy

### MVP First (User Story 1 Only)

1. Выполнить фазы 1, 2 и 3.
2. Остановиться и показать портал владельцу; фазу 4 начинать после его ответа. На компьютере порталом уже можно пользоваться, выбирая дату в поле.

### Incremental Delivery

1. Фазы 1–3: отчёт за любой день на компьютере.
2. Фаза 4: соседние дни и количество.
3. Фаза 5: портал на телефоне.
4. Фаза 6: полная проверка.
