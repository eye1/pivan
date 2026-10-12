---
task: T1329
pr: pending
category: Fixed
release_note_required: true
---

- T1329 — Repair Cockpit Cache hit rate staying unavailable despite valid session usage; refresh it with Cost after completed steps during a run and at settlement.
  - Technical: Preserve Pi session identity and response correlation through the native stats adapter without weakening stale-session guards or adding polling.
  - Risk/Migration: none; unavailable or invalid usage still shows —. Installed adoption requires a subsequent app update.
