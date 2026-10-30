---
task: T1457
pr: pending
category: Fixed
release_note_required: true
---

- T1457 — Reduce repeated scheduled-cleanup history work and avoid history probes for clearly open scratch owners, without weakening fresh deletion proofs.
  - Technical: Bounded exact-revision lifecycle walk reuse retains current task/status/HEAD checks; competing-owner discovery, provider proof, retention clocks and journals are unchanged.
  - Risk/Migration: No policy or data migration; source delivery requires a separately authorized compatible installation before installed behavior changes.
