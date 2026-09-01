---
task: T850
pr: pending
category: Fixed
release_note_required: true
---
- T850 — Aligned the packaged workspace scaffold task-state guidance with the accepted Kanban terminal-verifier pending hosted-CI policy so maintained workspaces no longer warn about that template drift.
  - Technical: Preserves async hygiene for registered pending hosted checks while keeping failed, unregistered, explicit-gate, protection, and open-PR cases blocking.
  - Risk/Migration: Existing installations need a rebuild/reinstall or release containing this scaffold baseline to receive the packaged update.
