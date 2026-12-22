---
task: T2425
category: Removed
release_note_required: true
---

- T2425 — Kanban automatic continuation is gone, along with **Automatic continues** and **Escalation model** in App Settings → Kanban. A stopped worker now waits for you or a watching coordinator.
  - Risk/Migration: none on the defaults (0 and no escalation model). A saved `kanban-auto-continue.json` and `scheduler.autoContinue` in old task records are ignored, not deleted.
