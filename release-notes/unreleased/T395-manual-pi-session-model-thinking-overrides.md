---
task: T395
pr: pending
category: Added
release_note_required: true
---
- T395 — Manual New Pi Session now presents optional model and thinking overrides before starting the session, matching the pattern already used by Kanban Start and Create task.
  - The Editor toolbar 🤖 button and ⌘⇧N shortcut open an override dialog instead of starting a session immediately.
  - No override is selected by default; leaving either field unset preserves the saved App Settings default or Pi's own default.
  - Override application failures are non-blocking: the session continues with Pi defaults and a concise warning is shown.
  - Technical: reused the shared `PiSessionOverridesFieldset` component and extended `openPiSession` to accept optional `PiSessionOverrides`.
