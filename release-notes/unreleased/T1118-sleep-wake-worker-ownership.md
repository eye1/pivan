---
task: T1118
pr: pending
category: Fixed
release_note_required: true
---

- T1118 — Resume now refuses a second Pivan worker when the saved session or task is already owned, including after the UI loses its session list. The original worker is preserved; a genuinely stopped worker can still be resumed.
  - Technical: Native admission precedes process creation, canonicalizes transcript aliases and retains OS ownership through child reaping. Kanban Resume opens the exact saved transcript at startup without an extra session switch. The main WebKit view disables discretionary background throttling, with bounded redacted native lifecycle logs for future reset diagnosis.
  - Risk/Migration: Background policy is best-effort mitigation, not a proven fix for every physical sleep/wake reset, and may increase background resource use. Existing crash recovery and cold-start selection policy remain unchanged. Locks protect participating Pivan workers, not arbitrary external Pi tools or workers from an older running build. No installation or live-session migration is performed by this source change.
