---
task: T0174
pr: pending
category: Changed
release_note_required: true
---

- T0174 — Full local validation now rejects Rust formatting and backend contract failures before expensive frontend and portable test suites, avoiding unnecessary work on invalid changes.
  - Technical: Both backend guardrail commands run early and exactly once; successful full validation retains all checks, and narrow/fast/focused profiles keep their existing coverage.
  - Risk/Migration: When multiple defects exist, backend failures may be reported first. No setup changes.
