---
task: T340
pr: pending
category: Changed
release_note_required: true
---

- T340 — App Settings now has a restart-persistent **Default Pi thinking level** preference, applied to fresh GUI-launched Pi sessions (manual Pi Harness, guided task creation, and Kanban Start) when no explicit per-run thinking override is selected.
  - Technical: Added a GUI-local `defaultPiThinkingLevel` field to `uiPrefsSlice` (persisted via localStorage, `null` = Use Pi default), selectors, a shared `applyDefaultPiThinkingLevelPreference` helper, an App Settings row with Choose/Use Pi default actions, and default application at the three fresh-session launch paths. Explicit Kanban Start per-run thinking override still wins; Kanban Resume is unchanged. Choices load from Pi `thinkingLevels` with a safe fallback list. The Pi session Settings modal is unchanged.
  - Risk/Migration: none. Operators who clear the preference get Pi's configured/default behavior as before. Note: Pi's own `set_thinking_level` command persists `defaultThinkingLevel` to `~/.pi/agent/settings.json`, so a per-run override can still leak into Pi's global default when no GUI default is set; a complete leak fix requires upstream Pi support and is tracked as a follow-up outside this task's GUI-local boundary.
