---
task: T2607
category: Changed
release_note_required: true
---

- T2607 — Duty now has an epic assistant's rights: it can start, resume, message and close tasks it watches or created, approve their chains and pass on your decisions to workers. Only what Pivan hands it, its badge and how it starts differ.
  - Duty messages are headed **Operator decision via duty session**. **Stop** ends only the response, and an open Duty session keeps working on what it watches when Duty is switched off.
  - After a restart or Resume the same Duty conversation is on duty again, so Pivan no longer opens a second one beside it.
  - Technical: Duty uses the epic assistant's permission path and watches the work Pivan hands it.
  - Risk/Migration: Duty can tell a worker to merge or resume without you. Duty conversations saved earlier gain these rights when resumed. App and runtime must match.
