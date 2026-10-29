---
task: T1453
pr: pending
category: Removed
release_note_required: true
---

- T1453 — Removed the app-bundled `/rh-hygiene` prompt; shared cleanup audits and automatic safe dev-process cleanup remain available.
  - Technical: Working sessions retain eight native skills and no app-owned prompts. Historical prompt-bearing resource generations remain recognizable under existing retention safety rules.
  - Risk/Migration: Independent custom prompts and legacy command documents are preserved. Older installed apps/sessions may still expose the old prompt; adoption requires a separately authorized app update, not workspace cleanup.
