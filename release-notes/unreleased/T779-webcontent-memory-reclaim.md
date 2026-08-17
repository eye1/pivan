---
task: T779
pr: pending
category: Added
release_note_required: true
---

- T779 — About diagnostics now include a guarded “Free WebContent memory” action that restarts Pivan only when no sessions, dirty tabs, or live Pi child processes are active, allowing operators to reclaim native WebKit memory left behind after heavy rendering.
  - Technical: Adds a WebContent memory pressure classifier and a dedicated restart command for safe memory reclamation.
  - Risk/Migration: the action restarts the app UI and is blocked when active work could be disrupted.
