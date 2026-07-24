---
task: T725
pr: pending
category: Fixed
release_note_required: true
---
- T725 — Fixed new `pivan-harness create-task-stub` checklists so their epic breadcrumb links resolve to the owning epic index without manual repair.
  - Technical: the generated root checklist link is now computed relative to the task folder and covered by portable harness regression tests.
  - Risk/Migration: affects future task stubs only; historical checklists are not rewritten.
