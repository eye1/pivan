---
task: T1652
pr: pending
category: Fixed
release_note_required: true
---

- T1652 — Remote CI now shows and copies the complete current protected-branch report: repository/branch, result, last check and run links, without diagnostic or historical clutter. Unrelated malformed historical tasks no longer make old repositories appear relevant.
  - Technical: Monitor-specific lifecycle reading and bounded invalid-read bookkeeping preserve fair retries, retained failures and strict shared lifecycle/merge safety. Display and Copy share one deterministically ordered report.
  - Risk/Migration: Matching source helper/app adoption is required; no historical task edits or live-store reset. Source delivery does not install or restart Pivan.
