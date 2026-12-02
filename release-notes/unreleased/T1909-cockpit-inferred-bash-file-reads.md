---
task: T1909
category: Added
release_note_required: true
---

- T1909 — Cockpit's Largest files read and Context files read now include files the AI read with simple Bash commands (`cat`, `sed -n`, `head`, `tail`, `nl`, `awk` line ranges, including after `cd`). These rows are tagged **Inferred**, show an approximate `≈` size and have their own inferred total; exact read totals are unchanged.
  - Technical: Pivan's Bash delegate attaches estimated reads as display metadata on successful results; pipelines, redirections and sessions saved before this change show none.
  - Risk/Migration: none.
