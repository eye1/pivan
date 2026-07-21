---
task: T669
pr: pending
category: Changed
release_note_required: true
---
- T669 — App Settings now offers a single confirmed Reset workspace action that forgets the remembered selection without deleting workspace files, warns that active GUI Pi sessions will end, and restarts Pivan into startup setup.
  - Technical: release builds now use only the persisted startup selection for workspace identity; `PIVAN_WORKSPACE_ROOT` remains a dev/test fallback after persisted selection.
  - Risk/Migration: production launches without a remembered workspace return to startup setup instead of falling back to environment, cwd, executable ancestry, or a default home path.
