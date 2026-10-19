---
task: T1367
pr: pending
category: Changed
release_note_required: true
---

- T1367 — Harness help now groups commands by function and explains their purpose instead of listing script paths, with separate guidance for built-ins, the machine JSON interface and low-level compatibility use.
  - Risk/Migration: command names, arguments, dispatch and safety behavior are unchanged; installed operators need a compatible harness update to see the new help.
