---
task: T341
pr: pending
category: Added
release_note_required: true
---

- T341 — The guided Create task dialog now offers optional per-session model and thinking-level overrides, matching the Kanban Start task behavior.
  - Optional model picker and thinking-level selector default to no override; the saved App Settings default model/thinking still applies when no explicit override is chosen.
  - Selected overrides apply only to the Create task clarification Pi session (before the initial prompt) and never to the created task ticket or future runs.
  - Technical: Extracted a shared `PiSessionOverridesFieldset` + `PiSessionOverrides` type reused by both Create and Start dialogs; `startGuidedCreateTaskSession` mirrors Kanban Start override-or-default ordering. Load/apply failures are non-fatal and surface a concise warning.
  - Risk/Migration: none. Start task runtime semantics are unchanged; the Start override UI is compacted but behavior-preserving.
