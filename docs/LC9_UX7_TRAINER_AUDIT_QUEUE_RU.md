# LC9 UX-7 — trainer audit work queue

Baseline: 7e3b34efd3b1117bbb6651f2cd908a742f09e9fa (CI 90, 6/6 PASS).

Only internal trainer dashboard: owned pending assignments, overdue / next seven calendar days including today / later / replanning; accepted native L1 results in selected report period. No wider rights, no inferred lesson, no DB migration. Existing aggregate L1 statistics and other role dashboards retained. Exact source reread before open and again when loading editor; existing 20 binary criteria and submission unchanged. Back reloads the same filter/page and restores list scroll and focus. Desktop right pane; mobile full viewport.

Regression: future lesson blocks the form, isolated checkpoint with 6 overdue + 1 upcoming + 1 later + 1 done, exact same-day lessons, denied out-of-scope filters, 1440/390, exact 20x2, restored scroll and focus. The original source checkpoint must remain byte-identical. CI result and screenshots are pending, not a production release.
