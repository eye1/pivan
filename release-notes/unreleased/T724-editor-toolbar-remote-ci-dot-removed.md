---
task: T724
pr: pending
category: Changed
release_note_required: true
---

- T724 — Editor toolbar CI indicators (local and remote) no longer show a leading decorative dot before the label.
  - Technical: Removed `workspace-ci-indicator-dot` / `workspace-ci-indicator-dot--remote` markup from `WorkspaceCiIndicator` and `RemoteCiIndicator`, plus now-unused CSS. Toolbar network and harness-divergence indicator dots are unaffected.
  - Risk/Migration: none.
