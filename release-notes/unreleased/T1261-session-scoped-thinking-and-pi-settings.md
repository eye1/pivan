---
task: T1261
pr: pending
category: Fixed
release_note_required: true
---

- T1261 — Changing an AI session’s thinking no longer changes shared defaults or other sessions’ indicators. Click its thinking indicator for a dedicated supported-model picker. The remaining Pi controls now live in App Settings → Pi configuration, also opened by `/settings`, and work without an active session.
  - Risk/Migration: Existing Pivan fresh-session defaults and saved Resume settings are preserved. Global Pi control changes apply to future processes, not already connected sessions; project settings may override them. Unsupported old flat configuration keys remain untouched.
