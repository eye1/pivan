---
task: T1621
pr: pending
category: Added
release_note_required: true
---

- T1621 — Contributors now get a blocking production-only Python dead-code ratchet locally and in CI; test references cannot hide otherwise unused helpers.
  - Technical: Pinned Vulture scans production inputs at its function/class category, with exact reviewed debt and dynamic-entrypoint dispositions rather than broad name suppressions. This name-based check is not complete reachability analysis.
  - Risk/Migration: Local final validation and portable scanner tests need the separate development-tool pin in the selected Python 3.12 environment; the check never installs tools or changes the installed Pivan runtime.
