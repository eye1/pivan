---
task: T298
pr: pending
category: Added
release_note_required: true
---
- T298 — Native harness/control git sync now also runs on a minimum scheduled opportunity about once per minute while RepoHub is open and a workspace is loaded, so local harness state stays fresh with GitHub/origin without waiting for a file edit or Pi lifecycle trigger.
  - Technical: a 60-second interval reuses the existing safe native harness git cleanup thunk, gated on native sync enabled, a loaded workspace root, no sync in flight, and a 60-second skip window after any relevant cleanup or Pi turn-done flush attempt. Exclusions and dirty/conflict skip-and-notify safety are unchanged.
  - Risk/Migration: none.
