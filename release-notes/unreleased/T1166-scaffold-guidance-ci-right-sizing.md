---
task: T1166
pr: pending
category: Fixed
release_note_required: true
---

- T1166 — Scaffold guidance no longer adds native CI to changes that only need frontend or harness checks.
  - Technical: Local and hosted classifiers ignore neutral documents in mixed domain selection. A lightweight ownership check still catches missing, new or renamed scaffold paths; real native, manifest and executable/config changes retain stronger coverage. Scoped tests now protect structure, navigation and prompt rendering instead of editorial wording/style inventories.
  - Risk/Migration: No command changes or installation required for contributor CI; no measured speedup claim.
