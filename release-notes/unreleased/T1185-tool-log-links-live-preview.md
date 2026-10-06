---
task: T1185
pr: pending
category: Added
release_note_required: true
---

- T1185 — Open tool log paths from Cockpit Session and Debug (formerly AI Trace) in a bounded read-only preview. Refresh explicitly or turn on per-tab Auto-refresh, initially Off; paused reading positions remain stable as logs grow.
  - Technical: Verified originating Bash context resolves supported PIVAN paths without shell evaluation. Native admission limits reads to approved concrete roots and regular text tails; missing, rejected and limited-history states remain visible.
  - Risk/Migration: none. Existing histories remain unchanged; references without proven context stay unresolved, and no log contents or refresh settings are persisted across restart.
