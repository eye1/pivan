---
task: T2502
category: Fixed
release_note_required: true
---

- T2502 — Task base sync and workspace publication wait briefly for another Pivan Git operation. If the lock stays busy, they report that nothing changed and the same command can be run again. Doctor keeps the last recording failure date without treating it as current when later records are readable.
