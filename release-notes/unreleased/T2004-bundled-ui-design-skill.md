---
task: T2004
category: Added
release_note_required: true
---

- T2004 — UI work in any repository now follows a short built-in UI design default: compact layouts, data that refreshes on events without disturbing what you are doing, and a check of the rendered result and its contrast, with an honest note of anything that could not be checked. A repository's own UI guidance can add to or override it.
  - Technical: Bundles the `ui-design` skill; Guided Create and the Kanban dispatcher route UI work to it. Pivan's `docs/ui-design-and-copy.md` keeps only Pivan-specific additions. Earlier resource generations remain recognized without rewriting their bytes.
  - Risk/Migration: Guidance only. Available in a later app build; installed resources and running sessions are unchanged.
