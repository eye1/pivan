---
task: T413
pr: pending
category: Removed
release_note_required: true
---

- T413 — Removed the dead Cockpit → General session-context toolbar so the General tab no longer shows the `Session file path unavailable/loading` fallback widget.
  - Technical: removed `CockpitSessionToolbarModel`, `SessionContextToolbar` component, `sessionToolbar` prop, and `livePiSessionLabel`/`livePiSessionPath` selectors with no remaining readers. The four-quadrant General widget grid layout is unchanged.
  - Risk/Migration: none.
