---
task: T1659
pr: pending
category: Changed
release_note_required: true
---

- T1659 — Reduce protected Remote CI observation overhead while keeping fresh scoped evidence and the complete named report.
  - Technical: Small sequential REST acquisition groups reuse connections and reduce helper launches; irrelevant no-CI catalog proofs are avoided without changing trusted setup or merge checks. Partial provider refusals retain known failures and useful neighboring results.
  - Risk/Migration: No stored-evidence migration or installed rollout. Grouped reads require configured GitHub CLI authentication and curl; unavailable transport remains honest uncertainty, never cached success.
