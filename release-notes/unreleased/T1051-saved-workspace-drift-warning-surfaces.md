---
task: T1051
pr: pending
category: Fixed
release_note_required: true
---

- T1051 — Saved workspaces now receive a read-only template drift check on load or workspace switch, with a non-blocking banner and current details in App Settings and About. Recheck refreshes all surfaces and copied diagnostics without reopening setup.
  - Workspace-only extras remain informational. No files are repaired automatically, and saved-workspace entry is not blocked by readiness checks.
  - Risk/Migration: no persisted-state migration; available in a future app build/release.
