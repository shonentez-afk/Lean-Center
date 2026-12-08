# LC9 UX-7 — trainer audit work queue

Baseline: 7e3b34efd3b1117bbb6651f2cd908a742f09e9fa (CI 90, 6/6 PASS).

Only internal trainer dashboard: owned pending assignments, overdue / next seven calendar days including today / later / replanning; accepted native L1 results in selected report period. No wider rights, no inferred lesson, no DB migration. Existing aggregate L1 statistics and other role dashboards retained. Exact source reread before open and again when loading editor; existing 20 binary criteria and submission unchanged. Back reloads the same filter/page and restores list scroll and focus. Desktop right pane; mobile full viewport.

Regression: future lesson blocks the form, isolated checkpoint with 6 overdue + 1 upcoming + 1 later + 1 done, exact same-day lessons, denied out-of-scope filters, 1440/390, exact 20x2, restored scroll and focus. The original source checkpoint must remain byte-identical. CI result and screenshots are pending, not a production release.

## Приёмка CI №92 и визуальная доводка

[CI №92](https://github.com/shonentez-afk/Lean-Center/actions/runs/48017299671), SHA `04f132dbecfad5e0a121cf3447324c6975f6c2fa`: 6/6 PASS. Реальные тесты очереди: просрочка 6, ближайшее 1, позднее 1, факт 1; будущее занятие, два точных занятия за один день, 20×2, возврат на 1440/390. [Скриншоты](https://github.com/shonentez-afk/Lean-Center/actions/runs/48017299671/artifacts/16149490159). [Серверный ZIP](https://github.com/shonentez-afk/Lean-Center/actions/runs/48017299671/artifacts/16150543731), внутренний SHA-256 `26a9994c67229db32241a652db2533d7b7a04f3d5a4c3945a91fee3107066d7a`. Изолированный межверсионный прогон CI90 → CI92 на синтетической базе: 9/9 PASS (5 входов, записи/вложения, новая запись, обратный запуск и восстановление копии). Это не рабочий VPS и не частная годовая база.

В PNG обнаружен визуальный дефект: верхняя кнопка перекрывает заголовок; у редактора дублирующий возврат. Следующая точечная правка: отдельная непрокручиваемая панель возврата, прокручиваемое тело с начальной позицией 0, единственная кнопка, выбранная строка выделена, обновление очереди после штатной команды планирования. Существующий discard guard и серверные команды сохранены. Добавлены реальные браузерные проверки геометрии, единственного возврата, фиксации панели при прокрутке и сброса выделения. Приёмка этой правки требует нового CI/PNG; рабочий VPS не менять.
