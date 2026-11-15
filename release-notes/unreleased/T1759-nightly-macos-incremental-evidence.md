---
task: T1759
pr: pending
category: Changed
release_note_required: true
---

- T1759 — Nightly macOS validation now adds macOS-specific evidence only: coverage collection and the redundant full portable harness/Rust reruns are removed, and the Linux gate skips macOS allocation only when documentation-only changes follow a revision whose macOS job actually passed.
  - Technical: new `scripts/nightly_macos_gate.py` (admission) and `scripts/nightly_macos_selection.py` (risk-selected uninstrumented harness/Rust tests with required-native-case checks); production app assembly is unchanged.
  - Risk/Migration: workflow and repository-operation change only; revert the PR to restore the previous nightly profile.
