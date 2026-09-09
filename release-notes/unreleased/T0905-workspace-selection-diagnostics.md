---
task: T0905
pr: pending
category: Added
release_note_required: true
---

- T0905 — Startup setup and About diagnostics now show the saved workspace file path and distinguish missing files, access/read errors, malformed JSON, and invalid selections. Copyable first-read evidence remains available if a later read succeeds.
  - Technical: Diagnostics are process-local, exclude raw file contents, and do not change workspace selection, legacy recovery, or readiness policy. This diagnostic step does not claim to fix post-install reselection.
  - Risk/Migration: Diagnostic text contains local paths; review it before sharing. No state migration or permission changes.
