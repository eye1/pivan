---
task: T1443
pr: pending
category: Added
release_note_required: true
---

- T1443 — GUI assistants can delegate a new ticket to a background guided Create session without leaving your current session. Open its notification to attend the normal clarification flow.
  - Technical: `pivan-harness task-create-session` accepts bounded JSON with independent planning/implementation preferences; implementation autostart defaults off. Existing approvals and explicit direct-creation overrides remain respected.
  - Risk/Migration: Requires matching app and packaged harness support; source delivery does not install or restart the app. Unknown startup outcomes retain exact request/session identities and must not be blindly retried.
