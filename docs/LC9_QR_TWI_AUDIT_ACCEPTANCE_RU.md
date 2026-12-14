# LC9 — карта приёмки QR рабочего места → СОП → TWI → аудит I уровня

Дополнение к [протоколу №9](https://github.com/shonentez-afk/Lean-Center/issues/9), F3/F4. Дата локальной проверки: 14.12.2026.
Контрольный продукт: CI №94, SHA `10647bac0feb58583d6ba02a514944ff12996527`. Ветки main, stable/lc9-ci94 и feature/lc9-ux-transfer на момент проверки указывали на этот SHA. Документ хранится в отдельной документационной ветке; приложение и CI не меняются.
[CI №94 — 6/6 PASS](https://github.com/shonentez-afk/Lean-Center/actions/runs/48051345832) · [пакет Linux x64](https://github.com/shonentez-afk/Lean-Center/actions/runs/48051345832/artifacts/16168365822) · [исходник схемы в Library](https://chatgpt.com/library?file_id=libfile_146dbd9a7f7c8191965fccce33968b82).

## 1. Карта тестов

Сохранена структура исходной схемы. ID — номера проверок, не новые функции и не новые шаги CI. Условие SOP-02 отражает фактически проверенную защиту; открытие исторического плана после замены СОП не объявляется прошедшим.

```mermaid
flowchart TD
  qr["Рабочее место<br/>Сканирует один QR"]
  gate{"QR-01<br/>Есть видимое назначение?"}
  sop["SOP-02 · Сотрудник<br/>Действующая СОП v2"]
  card["QR-01 · Сотрудник<br/>Карточка рабочего места"]
  lesson["SOP-02 · Инструктор<br/>Назначение на связанной v1"]
  valid{"Редакция назначения<br/>действует?"}
  plan["План TWI связанной редакции<br/>Доступен по действующей СОП"]
  stale["SOP-02 · v1 сохранена<br/>Не подменять на v2<br/>СОП и план TWI заблокированы"]
  date["Инструктор<br/>Проводит занятие и отмечает дату"]
  fact["Обучаемый<br/>Подтверждает факт участия"]
  same["AUD-03<br/>Два занятия одного обучения в один день<br/>Аудит назначен на ID второго"]
  sources["Мой план / Календарь / Рабочее место<br/>Один и тот же schedule_id"]
  audit["AUD-03 · Внутренний тренер<br/>Точное второе занятие и session_id"]
  result["20 бинарных отметок, рекомендации<br/>Сохранение и повторное открытие"]
  task["Руководитель / ответственный<br/>При необходимости: поручение → исполнение → проверка"]
  qr --> gate
  gate -->|Нет · одна доступная действующая СОП| sop
  gate -->|Да| card
  card -->|Отдельная ссылка на текущую СОП| sop
  card -->|Назначение| lesson
  lesson --> valid
  valid -->|Да| plan
  valid -->|Нет · v1 заменена на v2| stale
  plan --> date
  date -->|После занятия| fact
  date --> same
  same --> sources --> audit --> result
  result -->|Если требуется действие| task
  classDef blue fill:#E8F1FF,stroke:#8796A8,color:#17263A;
  class qr,gate,sop,card blue;
  classDef green fill:#E7F7EF,stroke:#8796A8,color:#17263A;
  class lesson,valid,plan,date,fact green;
  classDef violet fill:#F0E9FC,stroke:#8796A8,color:#17263A;
  class same,sources,audit,result violet;
  classDef amber fill:#FFF2D8,stroke:#8796A8,color:#17263A;
  class stale,task amber;
```

Контрольные этапы выполняются последовательно на синтетической копии: сначала v1 действует (QR-01 и AUD-03), затем публикуется v2 (SOP-02). Сканирование не создаёт назначения, факта или допуска. При отсутствии видимого назначения и нескольких доступных СОП показывается список, а не произвольный документ. Поручение не возникает автоматически из каждого аудита.

## 2. Предусловия, действие, результат, существующий тест

| ID | Предусловия | Действие | Ожидаемый результат | Существующие проверки на точном SHA |
| --- | --- | --- | --- | --- |
| QR-01 | Одно рабочее место, ровно одна доступная действующая СОП; два независимых входа, только у второго есть видимое согласованное назначение | Открыть один и тот же QR под обоими аккаунтами; во втором случае открыть отдельно назначение и СОП | Без работы — документ; с работой — карточка места, точное назначение и отдельная ссылка на текущую СОП, без выдачи новых прав | [LC832 L146–150 — автоматическое открытие](https://github.com/shonentez-afk/Lean-Center/blob/10647bac0feb58583d6ba02a514944ff12996527/tests/lc832-workplace-qr.test.mjs#L146-L150); [LC836 L74–125 — не пропускать назначение, точный лист](https://github.com/shonentez-afk/Lean-Center/blob/10647bac0feb58583d6ba02a514944ff12996527/tests/lc836-workplace-work.test.mjs#L74-L125); [реальный выбор маршрута](https://github.com/shonentez-afk/Lean-Center/blob/10647bac0feb58583d6ba02a514944ff12996527/server/lc81/library-ui.js#L493-L539) |
| SOP-02 | Один документ; сначала v1 эффективна, TWI связан с v1; затем штатно опубликована v2 | Открыть каталог и текущий документ, затем прежнее назначение. Сравнить ID/версию, подписи на ПК/телефоне | Каталог/текущая ссылка — v2; назначение хранит v1, не происходит подмены. Если прежняя редакция утратила силу, штатная защита запрещает обучение по ней. Требование читать исторический лист/план отдельно уточняется | [LC831 L45–241 — стабильный QR при публикации](https://github.com/shonentez-afk/Lean-Center/blob/10647bac0feb58583d6ba02a514944ff12996527/tests/lc831-sop-qr.test.mjs#L45-L241); [LC832 L117–144 — текущая редакция](https://github.com/shonentez-afk/Lean-Center/blob/10647bac0feb58583d6ba02a514944ff12996527/tests/lc832-workplace-qr.test.mjs#L117-L144); [LC836 L105–122 — защищённый лист назначения v1](https://github.com/shonentez-afk/Lean-Center/blob/10647bac0feb58583d6ba02a514944ff12996527/tests/lc836-workplace-work.test.mjs#L105-L122); [LC836 L293–334 — замена редакции, запрет устаревшей](https://github.com/shonentez-afk/Lean-Center/blob/10647bac0feb58583d6ba02a514944ff12996527/tests/lc836-workplace-work.test.mjs#L293-L334) |
| AUD-03 | Согласованное TWI по действующей редакции; два фактических протокола в один день с разными lesson_id/session_id; аудит назначен тренеру на второй ID | Открыть из Моего плана, календаря, рабочего места. Сохранить черновик, попытаться подставить первое занятие, заполнить 20 отметок и зарегистрировать. Открыть после перезапуска | Один schedule_id, закреплённые второй lesson_id и session_id, без выбора источника в форме. Подмена 409, чужой доступ запрещён, один результат и прежняя связь после повторного открытия | [LC9 уроки L7–41](https://github.com/shonentez-afk/Lean-Center/blob/10647bac0feb58583d6ba02a514944ff12996527/tests/lc9-twi-lessons.test.mjs#L7-L41); [создание двух протоколов L658–694](https://github.com/shonentez-afk/Lean-Center/blob/10647bac0feb58583d6ba02a514944ff12996527/tests/lc9-first-setup.test.mjs#L658-L694); [назначение, черновик, подмена и итог L755–826](https://github.com/shonentez-afk/Lean-Center/blob/10647bac0feb58583d6ba02a514944ff12996527/tests/lc9-first-setup.test.mjs#L755-L826); [браузер: рабочее место L137–185](https://github.com/shonentez-afk/Lean-Center/blob/10647bac0feb58583d6ba02a514944ff12996527/tests/lc9-native-work-browser.mjs#L137-L185), [план/календарь/реестр L186–300](https://github.com/shonentez-afk/Lean-Center/blob/10647bac0feb58583d6ba02a514944ff12996527/tests/lc9-native-work-browser.mjs#L186-L300); [SQLite readback L2514–2519](https://github.com/shonentez-afk/Lean-Center/blob/10647bac0feb58583d6ba02a514944ff12996527/tests/lc9-first-setup.test.mjs#L2514-L2519) |

## 3. Новый локальный прогон

Точный внешний артефакт SHA-256 `892c5699638f4622c1ccc7b09aca9da2903c06842c178421dccaf1402ffaaa76`; внутренний ZIP `de424b9034c9286d8397d32b6a3053c0c0b2e4e7c6a0c4d540e573bb27b03302`. Штатная установка под непривилегированным пользователем — 2021 файл, Node 22.16.0. Отдельная временная папка, новая синтетическая база, loopback, планировщик отключён. Нет доступа к рабочему VPS/данным.

**Модульные проверки 4/4 PASS.** Точный файл `tests/lc9-twi-lessons.test.mjs`, Git blob `4e668ab329b63ab53f9f149a5848679a273b5a72`, проверен локальным git hash-object: оба теста PASS. Дополнительно перенесены без изменения проверочных утверждений первые компонентные test() из [LC831 L16–44](https://github.com/shonentez-afk/Lean-Center/blob/10647bac0feb58583d6ba02a514944ff12996527/tests/lc831-sop-qr.test.mjs#L16-L44) и [LC832 L17–57](https://github.com/shonentez-afk/Lean-Center/blob/10647bac0feb58583d6ba02a514944ff12996527/tests/lc832-workplace-qr.test.mjs#L17-L57) в отдельные временные harness-файлы. SQL загружен из pilotSql точного runtime, без тяжёлых браузерных fixture-импортов. Это 2 локальных компонентных проверки, а не повтор всего оригинального браузерного файла.

**Нативная сквозная диагностика 7/7 PASS по её фактическим утверждениям.** Это временный диагностический сценарий, не новый тест в репозитории. Данные созданы штатным первичным мастером, независимыми заявками на доступ, локальной процедурой владельца для подписантов, штатной публикацией и защищёнными HTTP-командами. Сначала отдельная диагностика QR/редакций 6/6, затем полный совместный сценарий 7/7 на другой новой синтетической базе.

- QR-01: место `45a57cea-2077-48ab-86d8-517a2515846d`, в обоих ответах total=1; у читателя 0 training/0 audits, у обучаемого одно назначение `5c62fe0e-9275-4dcd-b444-785379343bf2`. Чужое назначение HTTP 404. Это серверное подтверждение предпосылок реального UI-ветвления, не новый скриншот обоих входов.
- AUD-03: первое занятие `45e82a87-f3e7-4f01-ad00-135e6f2981bc`, второе `ddfdfc07-8d5e-41df-b34c-27600cfa92fe`; одна дата, разные session_id. Второе session_id `32b17af9-05d4-4a80-a535-5939fdaf8fff`. План `aaebc201-6fcc-4ae0-b2fc-e001633bac1b` присутствует в плановом, календарном и QR-представлении; calendar/detail и quality/planned-audit с workplace_id и без него возвращают одинаковое занятие. Черновик повторно открыт; подмена session_id первого занятия — 409 в draft и submit. Результат `e0125224-47ff-4f14-a6dd-79024ccf9721` содержит 20 ответов, повтор submit идемпотентен, после штатного stop/start точный lesson_id, session_id и SOP revision сохранены. Инструктору форма запрещена (403).
- SOP-02: v1 `60d591f8-948c-44aa-b501-6a108acf1c5c`, v2 `67bf8285-6527-42e9-9afe-04e6532739c1`. До публикации v2 запросы training/sop и training/twi возвращали v1. После штатной публикации v2 с impact=retrain каталог, library/current-card и список СОП рабочего места возвращают v2, а training/detail и QR-назначение — прежнюю v1 (current=false, can_sop=false). Оба запроса training/sop и training/twi старого назначения возвращают 422, «Нужен действующий СОП». После перезапуска обе идентичности сохранены.

**Воспроизводимое уточнение SOP-02:** стабильная версия не открывает интерактивный план TWI заменённой СОП. [sourceRevision L72–77](https://github.com/shonentez-afk/Lean-Center/blob/10647bac0feb58583d6ba02a514944ff12996527/server/lc81/training-commands.mjs#L72-L77), [trainingSop L616–623](https://github.com/shonentez-afk/Lean-Center/blob/10647bac0feb58583d6ba02a514944ff12996527/server/lc81/training-commands.mjs#L616-L623), [UI плана L300–312](https://github.com/shonentez-afk/Lean-Center/blob/10647bac0feb58583d6ba02a514944ff12996527/server/lc81/training-ui.js#L300-L312). Это намеренная защита, совпадающая с существующим LC836. Не считать дефектом без уточнения, требуется ли отдельное право чтения исторического плана. Не менять защиту/привязку. Если пользователь требует видеть содержание v1 после её замены, необходим отдельный согласованный read-only сценарий и отрицательная проверка запрета нового факта обучения.

## 4. Подтверждение браузерным CI №94 (прежний прогон)

[foundation-regression, job 147425559812](https://github.com/shonentez-afk/Lean-Center/actions/runs/48051345832/job/147425559812), [browser-regression, job 147425559408](https://github.com/shonentez-afk/Lean-Center/actions/runs/48051345832/job/147425559408). Реальные метки журнала:
- QR-01: LC832_PLACEMENT_SCOPE_CONFLICT_FALLBACK_OK; LC832_WORKPLACE_PILOT_MOBILE_DECODE_RENAME_ARCHIVE_OK; LC9_MP6_MOBILE_QR_ASSIGNED_SOP_PROTECTED_SHEET_OK; LC836_WORKPLACE_EXACT_ASSIGNMENT_NATIVE_AUDIT_AND_DENIAL_OK.
- SOP-02: LC831_QR_STABLE_MOBILE_LOGIN_PUBLICATION_WITHDRAWAL_OK; LC833_WORKPLACE_RECHECK_CURRENT_REVISION_OK (проверка в LC832); LC9_MP6_MOBILE_QR_ASSIGNED_SOP_PROTECTED_SHEET_OK; LC836_REPLACED_REVISION_FORBIDDEN_MOVE_AND_WITHDRAWAL_FAIL_CLOSED_OK.
- AUD-03: LC9_L1_FUTURE_LESSON_MOVE_CANCEL_EXACT_FACT_AND_TWO_PROTOCOLS_OK; LC9_L1_SAME_DAY_OTHER_LESSON_REJECTED_DRAFT_AND_SUBMIT; LC9_L1_SAME_LESSON_FROM_WORKPLACE_OK 1440/390; LC9_L1_WORKPLACE_INSTRUCTOR_DENIED_OK 1440/390; LC9_NATIVE_MYPLAN_TWO_PANEL_SOURCE_AND_FORM_OK audit 1440; LC95_CLEAN4D2D2_NATIVE_CALENDAR_SOURCE_RECHECK_OK audit plan 1440 / calendar 390; LC9_L1_BOUND_LESSON_AND_INLINE_ACTIONS_OK 1440/390; LC95_CLEAN6_NATIVE_AUDIT_TASK_MATRIX_COPY_REOPEN_CHECKPOINT_OK.
- Снимки из [артефакта 16164571563](https://github.com/shonentez-afk/Lean-Center/actions/runs/48051345832/artifacts/16164571563) (SHA-256 `f3433dd319827b73a48ea03fafc9f50ff6b2379e4468c65f301bb904f6856945`): `cards/form-audit-1440-viewport.png` (Мой план), `cards/form-audit-390-viewport.png` (календарь), `cards/audit-bound-workplace-form-1440-viewport.png`, `cards/audit-bound-workplace-form-390-viewport.png`, `cards/audit-bound-workplace-plan-1440-viewport.png`, `cards/audit-bound-workplace-plan-390-viewport.png`, `cards/audit-bound-registry-1440-viewport.png`. Сверены фактические PNG формы из трёх входов: одна и та же подпись занятия, инструктор, СОП, редакция, черновик. Это Chromium на заданных viewport, не физическое устройство.

## 5. Статус и недостающие проверки

| ID | Прошло автоматически | Проверено на реальном телефоне | Не проверено / следующий критерий |
| --- | --- | --- | --- |
| QR-01 | Локальный API одного места/двух аккаунтов PASS; обе ветви отдельно подтверждены CI | Нет | Один физический QR под обоими аккаунтами. Для единой автоматической проверки расширить имеющийся LC836 существующим сценарием без назначения на том же p.single; не создавать дублирующий файл. На 1440/390 проверить отдельные кнопки, точный документ и возврат. |
| SOP-02 | Локально v2/v1 и запрет 422 PASS; отдельные CI-проверки редакций PASS | Нет | В одном браузерном сценарии на 1440/390 показать v2 в каталоге/текущем листе, v1 в назначении, сообщение о недействующей редакции. Проверить понимание сотрудником на реальном ПК и телефоне. Исторический просмотр v1 после замены — отдельное требование на согласование, не PASS. Не ослаблять защиту. |
| AUD-03 | Локально HTTP: три входа, второй ID, draft/submit, 409, restart PASS; в CI Мой план 1440, календарь 390, QR 1440/390 PASS | Нет | Для симметрии расширить существующий native-browser сценарий Мой план на 390 и календарь на 1440; реальные QR, телефон и ПК проверить вручную. Не дублировать уже покрытые сценарии. |

Итог: автоматическое покрытие подтверждено в указанных границах. Не объявлять весь сквозной сценарий принятым на физических устройствах. Не изменять исходное ТЗ, код, меню, права, рабочую БД, VPS, XLSX, ИИ и workflow. Задача №9 остаётся открытой до ручной приёмки/уточнения оставшихся требований. 
