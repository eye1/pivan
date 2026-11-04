---
task: T1590
pr: pending
category: Changed
release_note_required: true
---

- T1590 — Task guidance now favors early, iterative risk-selected behavior smoke after cheap checks and necessary builds, with final expensive hosted validation on the stable current PR head. This shortens behavior feedback without reducing coverage or weakening merge gates.
  - Technical: Aligns run, resume, repair and future epic/task defaults; neutral base integration retains only unaffected source-qualified evidence. Intentional early hosted feedback and artifact-dependent smoke remain valid.
  - Risk/Migration: Prospective guidance only; stronger saved contracts, native/platform/artifact requirements and exact-current-head required hosted checks remain binding. Source delivery does not update installed apps or rewrite historical tasks.
