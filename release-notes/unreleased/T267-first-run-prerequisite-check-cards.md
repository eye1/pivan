---
task: T267
pr: pending
category: Added
release_note_required: true
---
- T267 — Added first-run prerequisite check cards so setup can show actionable Git, GitHub SSH, GitHub CLI, Pi CLI, app identity, and harness validation status with retry, copy-fix, docs, and setup-log guidance.
  - Technical: adds a bounded non-interactive Tauri prerequisite check command and extends the workspace setup wizard with required-vs-warning result groups.
  - Risk/Migration: checks are read-only; the existing explicitly confirmed workspace clone remains the only mutating wizard action.
