---
task: T1131
pr: pending
category: Changed
release_note_required: true
---

- T1131 — Restore the pre-T1045 task flow with frequent explicit lane/state/next-action declarations instead of the later checkpoint, validation-journal and delivery framework.
  - Technical: The tracked source starts from `9b7dab05288c1bb819c70aba09e0dd95fd39e6f6`, with separately inventoried minimal declaration, critical safety and compatibility exceptions. The pre-rollback main remains on `archive/pre-t1131-major-revert-20261004-961874289064`. Published release history and current version identity are retained; unrelated later improvements require separate replay work.
  - Risk/Migration: This is a broad behavioral rollback, not a live task-data migration. Newer schema2/schema3 records must remain intact; the restored execution path refuses unsupported records rather than downgrading their gates or starting a worker. Finish existing workers with their compatible installed runtime before any separately approved runtime transition. Native duplicate-worker protection is retained. This source change neither releases nor installs the app, changes workspace guidance, nor cleans up task history.
