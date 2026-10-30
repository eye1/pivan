---
task: T1469
pr: pending
category: Fixed
release_note_required: true
---

- T1469 — New-task creators now check Start configuration explicitly and use safe workflow/autonomy defaults without starting implementation. Customized null configuration is rejected before creator verification succeeds; historical metadata and saved execution gates remain unchanged.
