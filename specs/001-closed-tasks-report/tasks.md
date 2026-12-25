# Tasks: Отчёт о закрытых задачах Zenkit To Do за дату

**Input**: Design documents from `/specs/001-closed-tasks-report/`

**Prerequisites**: [plan.md](./plan.md), [spec.md](./spec.md), [research.md](./research.md), [data-model.md](./data-model.md), [contracts/zenkit-api.md](./contracts/zenkit-api.md), [contracts/web-ui.md](./contracts/web-ui.md), [quickstart.md](./quickstart.md)

Список работ для исполнителя (разработчика или агента), который прочитал документы выше. Правила и тексты из них здесь не повторяются: задача называет документ и раздел.

**Tests**: входят в список, потому что их требует plan.md, раздел «Что обязательно покрыть тестами». Тест и проверяемый им код — одна задача: сначала пишется тест, затем код, пока тест не пройдёт. Так проект собирается после каждой задачи.

## Format: `[ID] [P?] [Story] Description`

- **[P]**: задача не зависит от незаконченных задач своей фазы и не меняет общих с ними файлов, поэтому её можно делать в любой момент фазы. Остальные выполняются по порядку номеров.
- **[US1], [US2]**: номер пользовательской истории из spec.md.
- **Вручную**: действие выполняет владелец портала. Все остальные задачи выполняет исполнитель, в том числе запуск портала с настоящим ключом.

Задача закончена, когда `.\mvnw.cmd test` завершается с `BUILD SUCCESS` и изменения закоммичены в ветку `001-closed-tasks-report`.

## Path Conventions

Сокращения путей от корня репозитория: `MAIN` = `src/main/java/zenkitportal`, `TEST` = `src/test/java/zenkitportal`, `RES` = `src/main/resources`.

Команды Maven выполняются с Java 25; как её выбрать, описано в quickstart.md, раздел «Запуск».

---

## Phase 1: Setup (Shared Infrastructure)

**Purpose**: пустое приложение, которое собирается и запускается.

- [ ] T001 Скачать архив `https://start.spring.io/starter.zip?type=maven-project&bootVersion=4.2.1&javaVersion=25&groupId=zenkitportal&artifactId=zenkit-portal&packageName=zenkitportal&dependencies=web,thymeleaf` во временный каталог и взять из него `pom.xml`, `mvnw`, `mvnw.cmd` и `.mvn/`. Проверить в `pom.xml`: родитель `spring-boot-starter-parent` 4.2.1, `java.version` 25, стартеры `webmvc` и `thymeleaf`, их тестовые стартеры и `spring-boot-maven-plugin`
- [ ] T002 [P] Добавить строку `target/` в `.gitignore`, не меняя существующие
- [ ] T003 Создать `MAIN/ZenkitPortalApplication.java` и `RES/application.yml`: `server.address` 127.0.0.1, `server.port` 8765, `portal.api-key-file` = `${PORTAL_API_KEY_FILE:../.zenkit-portal/api-key.txt}`, `portal.zenkit-base-url` = `https://base.zenkit.com/api/v1`, `portal.max-parallel-requests` 6, `portal.request-timeout` 30s, `portal.cache-ttl` 5m
- [ ] T004 Создать `MAIN/PortalProperties.java` (record с `@ConfigurationProperties("portal")` для пяти свойств `portal.*` из T003), `MAIN/PortalConfiguration.java` (bean `Clock.systemDefaultZone()`) и `TEST/ZenkitPortalApplicationTest.java`: контекст поднимается на случайном порту без файла с ключом, `server.address` равен 127.0.0.1

**Checkpoint**: `.\mvnw.cmd spring-boot:run` запускает приложение на порту 8765.

---

## Phase 2: Foundational (Blocking Prerequisites)

**Purpose**: модель данных, доступ к Zenkit только на чтение и защита портала. Без этого нельзя начинать ни одну историю.

- [ ] T005 [P] Создать модель текущего состояния в `MAIN/report/`: records `TaskList(long id, String shortId, String name, long folderId)`, `Task(String shortId, long listId, String title, boolean closed, List<Checklist> checklists)`, `Checklist(String uuid, List<Subtask> subtasks)`, `Subtask(String text, boolean closed)`. Пакет `report` не импортирует Spring, HTTP и JSON
- [ ] T006 [P] Создать `MAIN/report/HistoryEvent.java`: sealed interface с методами `long id()`, `Instant at()`, `long listId()`, `String taskShortId()` и вложенными records семи видов из data-model.md, раздел «HistoryEvent», с указанными там полями
- [ ] T007 [P] Создать `MAIN/zenkit/ZenkitException.java` с полем `Reason`. Значения: `KEY_FILE_MISSING` — файла с ключом нет или он пуст; `KEY_REJECTED` — 401 или 403 на перечень папок; `REQUEST_FAILED` — другой ответ 4xx, в том числе 401 и 403 на остальные запросы; `UNAVAILABLE` — 429 или 5xx после повторов, нет соединения, истекло время ожидания; `UNEXPECTED_RESPONSE` — нет обязательного поля или тело не JSON. Текст исключения не содержит ключ и заголовки запроса
- [ ] T008 Создать `TEST/zenkit/ApiKeyReaderTest.java` и `MAIN/zenkit/ApiKeyReader.java` с методом `String read()`: файл `portal.api-key-file` читается при каждом вызове; пробелы, переводы строк и BOM по краям отбрасываются; `KEY_FILE_MISSING` содержит абсолютный путь к файлу
- [ ] T009 [P] Создать `TEST/zenkit/StubZenkitServer.java` на `com.sun.net.httpserver.HttpServer`: слушает свободный порт 127.0.0.1; для метода и пути с параметрами принимает последовательность ответов (код, заголовки, тело, задержка) и отдаёт их по очереди, последний — повторно; запоминает полученные запросы вместе с заголовками и телом
- [ ] T010 Создать `TEST/zenkit/ZenkitHttpTest.java` и `MAIN/zenkit/ZenkitHttp.java` на `java.net.http.HttpClient` с методами `JsonNode get(String path)` и `JsonNode post(String path, Object body)`. Поведение — contracts/zenkit-api.md, разделы «Общие правила», «Разрешённые запросы» и «Ошибки». Проверить: ключ уходит в заголовке `Zenkit-API-Key`; запрос не из белого списка отклоняется, и сервер его не получает; повторы и паузы для 429 и 5xx; 4xx не повторяется; одновременно идёт не больше 6 запросов; ключа нет ни в исключении, ни в журнале. Паузу выполняет передаваемый в конструктор объект, в тесте он только записывает длительность
- [ ] T011 [P] Создать `TEST/web/LocalHostFilterTest.java` и `MAIN/web/LocalHostFilter.java`: запрос с `Host`, отличным от `127.0.0.1:<порт>` и `localhost:<порт>`, получает 403 на любой адрес, включая статические файлы. Порт берётся из `request.getLocalPort()`, тест идёт через настоящий сервер на случайном порту
- [ ] T012 Провести ревью фаз 1–2: вызвать скилл `/speckit-my-review-gate`; он сам находит непроверенные коммиты ветки. Задача закончена, когда по каждому замечанию принято решение и верные исправлены

**Checkpoint**: клиент отправляет только разрешённые запросы, портал отвечает только этому компьютеру.

---

## Phase 3: User Story 1 - Что я закрыл за выбранный день (Priority: P1) 🎯 MVP

**Goal**: пользователь выбирает дату и видит все закрытые в этот день задачи и подзадачи по спискам, а также элементы без даты закрытия.

**Independent Test**: открыть отчёт за день, закрытия которого известны, и сверить состав и время. Количество закрытых элементов добавляет история 2.

### Правила отчёта

- [ ] T013 [P] [US1] Создать в `MAIN/report/` records результата: `DayReport(LocalDate date, List<ListSection> lists, int closedTaskCount, int closedSubtaskCount, Instant loadedAt, List<String> failedLists)` с вложенными `ListSection(String name, List<TaskEntry> tasks)`, `TaskEntry(String title, boolean closed, Instant closedAt, List<SubtaskEntry> subtasks)` (`closedAt` равен `null`, если задача служит только заголовком) и `SubtaskEntry(String text, Instant closedAt)`; отдельно `UndatedItem(String listName, String taskShortId, String taskTitle, String subtaskText)` (`subtaskText` равен `null`, если речь о самой задаче)
- [ ] T014 [US1] Создать `TEST/report/ClosingTableTest.java` и `MAIN/report/ClosingTable.java` с методами `static ClosingTable replay(Collection<HistoryEvent>)` и `ClosingTable reconcile(Collection<Task>)`: шаги 3 и 5 из data-model.md, раздел «Как строится отчёт за день». Проверить: повторное открытие; повторное закрытие; переименование; перенос и два переноса подряд; удалённые задача и подзадача; две подзадачи с одинаковым текстом; одинаковое время событий; событие открытия без закрытия в загруженном периоде
- [ ] T015 [US1] Создать `TEST/report/DayReportBuilderTest.java` и `MAIN/report/DayReportBuilder.java` с методом `DayReport build(LocalDate, ZoneId, Collection<TaskList>, Collection<Task>, Collection<HistoryEvent>, Instant loadedAt, List<String> failedLists)`: шаги 1, 6 и 7 того же раздела, порядок и количество из раздела «DayReport». Проверить: сценарии приёмки истории 1 из spec.md; закрытие ровно в 00:00 относится к начавшемуся дню; день 2026-03-29 в зоне `Europe/Berlin` длится 23 часа; из двух подзадач с одинаковым текстом, закрытых в разные дни, в каждый день попадает одна; задачи-заголовки не входят в количество
- [ ] T016 [US1] Создать `TEST/report/UndatedFinderTest.java` и `MAIN/report/UndatedFinder.java` с методом `List<UndatedItem> find(Collection<TaskList>, Collection<Task>, Collection<HistoryEvent>)` по data-model.md, раздел «Как находятся элементы без даты». Проверить: задача и подзадача, созданные закрытыми; закрытая подзадача копии; из двух закрытых подзадач с одинаковым текстом время известно у одной — в результате одна

### Данные из Zenkit

- [ ] T017 [P] [US1] Создать вымышленные ответы Zenkit в `src/test/resources/zenkit/` (`folders.json`, `elements.json`, `entries.json`, `activities-page1.json`, `activities-page2.json`) по contracts/zenkit-api.md, раздел «Форма ответов»: все семь видов событий, неизвестный тип, событие без `listEntryShortId`, событие с `changedData: null`, событие типа 2 с `categories: []`, одно и то же событие на обеих страницах. Данные настоящей учётной записи не использовать
- [ ] T018 [US1] Создать `TEST/zenkit/EventParserTest.java` и `MAIN/zenkit/EventParser.java` с методом `Optional<HistoryEvent> parse(JsonNode)`: таблица типов и правила пропуска из contracts/zenkit-api.md, раздел «События»
- [ ] T019 [US1] Создать `TEST/zenkit/ZenkitApiTest.java` и `MAIN/zenkit/ZenkitApi.java` с методами `List<Folder> folders()` (вложенный record `Folder(long id, String name, List<TaskList> lists)`), `List<Task> tasks(long listId)` (сам запрашивает поля списка и определяет закрытый этап) и `List<HistoryEvent> events(long folderId, Instant since)`. Проверить на `StubZenkitServer` и файлах T017: отбор списков; закрытость по роли `done`, а не по названию; страницы задач до пустого массива; остановка ленты по `thereAreMoreResults` и по времени; удаление повторов по `id`; `UNEXPECTED_RESPONSE` без обязательного поля
- [ ] T020 [US1] Создать `TEST/loading/SnapshotLoaderTest.java`, `MAIN/loading/Snapshot.java` (record: списки, события, задачи, `failedLists`, `since`, `loadedAt`) и `MAIN/loading/SnapshotLoader.java` с методами `Snapshot loadSince(Instant since)` для отчёта и `Snapshot loadAll()` для элементов без даты; запросы идут параллельно на виртуальных потоках. Проверить: `loadSince` загружает задачи только затронутых списков и списков, в которые перенесли задачи; состояния из data-model.md, раздел «Состояния загрузки отчёта за день», причём сбой ленты добавляет в `failedLists` все списки папки, а сбой полей или задач — один список
- [ ] T021 [US1] Создать `TEST/loading/SnapshotCacheTest.java` и `MAIN/loading/SnapshotCache.java` с методами `Snapshot since(Instant)`, `Snapshot all()` и `void clear()` по research.md, раздел «Без базы данных, с кэшем в памяти на 5 минут». Проверить с управляемым `Clock`: срок 5 минут считается от `loadedAt`; для более позднего дня хватает загруженных данных, для более раннего идёт новая загрузка; неполные данные и ошибки не сохраняются; одновременные одинаковые запросы вызывают одну загрузку

### Страницы

- [ ] T022 [P] [US1] Создать `TEST/web/RussianPluralsTest.java` и `MAIN/web/RussianPlurals.java` с методами `String tasks(int)` и `String subtasks(int)`: «1 задача», «2 задачи», «5 задач», «11 задач», «21 задача», «0 подзадач»
- [ ] T023 [US1] Создать `TEST/web/ReportControllerTest.java`, `MAIN/web/ReportController.java` (`GET /`, `POST /refresh`), `MAIN/web/PortalErrorHandler.java`, `RES/templates/report.html`, `RES/templates/error.html` и `RES/static/portal.css` по contracts/web-ui.md: из раздела «Страница отчёта» — поле даты с кнопкой «Показать», дата отчёта и пункты 3–5; разделы «Адреса» и «Состояния страницы отчёта» — полностью. Сегодняшняя дата и часовой пояс берутся из `Clock`. Проверить каждое состояние с кодом и текстом, обе ошибки даты, сброс кэша и ответ 303, вывод `<script>` в названии задачи как текста. MockMvc запускается без фильтров: `LocalHostFilter` проверен в T011
- [ ] T024 [US1] Создать `TEST/web/UndatedControllerTest.java`, `MAIN/web/UndatedController.java` (`GET /undated`, `GET /undated/count`), `RES/templates/undated.html` и `RES/static/undated-count.js` по contracts/web-ui.md, раздел «Страница элементов без даты»; добавить в `RES/templates/report.html` пункт 6 раздела «Страница отчёта». Поле `text` в JSON формирует сервер через `RussianPlurals`. Проверить ответ 502 при неполных данных
- [ ] T025 [US1] Запустить портал с настоящим ключом и проверить: первый после запуска отчёт за сегодня открывается не дольше 10 секунд (SC-002); количество элементов без даты отличается от 84 задач и 531 подзадачи не больше чем на 5 %; поиск ключа в выводе консоли, который печатает только число совпадений, даёт 0. Если проверка не прошла, найти причину и исправить с тестом. Результаты без названий задач и списков записать в `specs/001-closed-tasks-report/research.md`, новый раздел «Проверка готового портала»
- [ ] T026 [US1] Провести ревью фазы 3 так же, как в T012: `/speckit-my-review-gate`

**Checkpoint**: MVP готов, отчётом за любой день можно пользоваться.

---

## Phase 4: User Story 2 - Просмотр соседних дней (Priority: P2)

**Goal**: переход между днями одним действием и количество закрытого за день.

**Independent Test**: открыть отчёт за сегодня, перейти на два дня назад и вернуться; на каждом шаге сверить дату, состав и оба количества.

- [ ] T027 [US2] Добавить ссылки «Предыдущий день», «Следующий день» и «Сегодня» в `MAIN/web/ReportController.java` и `RES/templates/report.html` по contracts/web-ui.md, раздел «Страница отчёта», пункт 1; сначала дополнить `TEST/web/ReportControllerTest.java`: верные даты на границе месяца и года, для сегодняшней даты «Следующий день» без ссылки
- [ ] T028 [US2] Добавить итог в `MAIN/web/ReportController.java` и `RES/templates/report.html` по пункту 2 того же раздела, с `RussianPlurals`; сначала дополнить `TEST/web/ReportControllerTest.java`: «24 декабря 2026, четверг», «Закрыто: 3 задачи и 5 подзадач», «3 задачи и 0 подзадач»
- [ ] T029 [US2] Провести ревью фазы 4 так же, как в T012: `/speckit-my-review-gate`

**Checkpoint**: обе истории работают.

---

## Phase 5: Polish & Cross-Cutting Concerns

**Purpose**: проверить портал целиком.

- [ ] T030 [P] Создать `README.md`: что делает портал, ссылка на `specs/001-closed-tasks-report/quickstart.md` для запуска, где лежит ключ
- [ ] T031 Выполнить проверки 8 и 9 из `specs/001-closed-tasks-report/quickstart.md`, раздел «Проверка отчёта», на запущенном портале; расхождение исправить вместе с тестом
- [ ] T032 Вручную: выполнить проверки 1–7, 10 и 11 из `specs/001-closed-tasks-report/quickstart.md`: они меняют данные в Zenkit, отключают интернет или требуют телефона. О расхождениях сообщить исполнителю
- [ ] T033 Вручную: в течение дня записывать всё закрытое и вечером сравнить запись с отчётом (SC-001). Дату и результат добавить строкой в `specs/001-closed-tasks-report/checklists/requirements.md`, раздел «Notes»; о расхождениях сообщить исполнителю

---

## Dependencies & Execution Order

### Phase Dependencies

- Фазы выполняются по порядку: каждая следующая использует код предыдущей. Фаза 4 дополняет страницу отчёта, которую создаёт фаза 3.
- Реализация закончена после T031. Портал принят после T032 и T033.

### Зависимости внутри фаз

- **Фаза 1**: T001 → T003 → T004.
- **Фаза 2**: T007 → T008; T007, T008 и T009 → T010; все → T012.
- **Фаза 3, правила отчёта**: T013 и T014 → T015; T013 и T014 → T016.
- **Фаза 3, данные**: T017 → T018 → T019 → T020 → T021.
- **Фаза 3, страницы**: T015 и T021 → T023; T016, T021, T022 и T023 → T024; T024 → T025 → T026.
- **Фаза 4**: T027 → T028 → T029.

---

## Parallel Example: User Story 1

Две цепочки не зависят друг от друга и сходятся на T023:

```text
Правила отчёта:     T013, T014 → T015, T016
Данные из Zenkit:   T017 → T018 → T019 → T020 → T021
```

Если их делают два исполнителя одновременно, каждому нужна своя рабочая копия (`git worktree`): в общей копии незаконченный код одного ломает сборку другому.

---

## Implementation Strategy

### MVP First (User Story 1 Only)

1. Выполнить фазы 1, 2 и 3.
2. Остановиться и посмотреть на результат T025. Порталом уже можно пользоваться, выбирая дату вручную.

### Incremental Delivery

1. Фазы 1–3: отчёт за любой день.
2. Фаза 4: переход между днями и количество.
3. Фаза 5: полная проверка.
