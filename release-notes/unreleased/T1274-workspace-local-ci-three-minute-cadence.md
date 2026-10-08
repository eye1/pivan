---
task: T1274
pr: pending
category: Changed
release_note_required: true
---

- T1274 — Workspace Local CI now checks on a three-minute cadence, reducing repeated local validation work while preserving the immediate initial check.
  - Technical: Requested reruns use the same three-minute cooldown; remote CI timing is unchanged.
  - Risk/Migration: Local recovery observations may take longer to appear; no settings or migration required.
