---
task: T0984
pr: pending
category: Internal
release_note_required: true
---

- T0984 — Isolated persisted Pi history, settings and temporary attachments from live-session orchestration without changing their behavior.
  - Technical: Core-only use-case/diff tests and native boundary checks protect hydration, settings preservation and read-only history reconstruction; backend ownership documentation records the wiring.
  - Risk/Migration: No transcript/settings migration, release or installation required by this source refactor.
