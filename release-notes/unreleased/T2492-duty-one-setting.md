---
task: T2492
category: Changed
release_note_required: true
---

- T2492 — **Duty is now one setting and on by default:** Pivan starts AI sessions by itself for finished tasks, friction and failed CI that no coordinator watches, in every epic. Turn it off in App Settings → AI sessions → **Duty**.
  - Risk/Migration: on after the update even if you never used it, and only for work finished or failed from then on. Keep it on for one Mac per shared workspace, or two Macs can handle the same work and create two repair tasks.
  - The per-epic Duty switch and **Start now** are gone.
