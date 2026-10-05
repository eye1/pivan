---
task: T1144
pr: pending
category: Added
release_note_required: true
---

- T1144 — About now shows a compact workspace-template status with read-only Recheck and expandable missing/changed-file or unavailable-check details.
  - Technical: Checks only embedded scaffold-owned paths for the selected workspace; ignores mutable content and extras, bounds reads, rejects symlinked owned paths and discards stale responses after workspace switches or closing About.
  - Risk/Migration: No workspace files are changed. No startup banner, Settings duplication, template adoption, release or installation is included.
