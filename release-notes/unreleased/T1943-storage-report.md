---
task: T1943
category: Added
release_note_required: true
---

- T1943 — `pivan-harness storage-report` produces the storage cleanup report in one read-only call: per category, the largest removal candidates and large kept items with owner task, status, Closed at, age, verdict and reason, plus a potential gain that counts shared files once.
  - Technical: `--json` (schema 1) and `--top N`; bounded no-follow, same-device measurement marks capped sizes as lower bounds; it lists closed tasks' worktrees that scheduled cleanup will not remove.
  - Risk/Migration: report only; it removes nothing and changes no cleanup periods.
