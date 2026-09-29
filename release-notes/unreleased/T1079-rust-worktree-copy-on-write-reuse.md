---
task: T1079
pr: pending
category: Added
release_note_required: true
---

- T1079 — Contributors can explicitly seed new Rust worktree targets with copy-on-write debug dependencies on supported macOS filesystems, retaining independent parallel builds and full debug/incremental behavior.
  - Technical: Private, verified, bounded seed generations exclude workspace and producer-path-dependent outputs; unsupported or incompatible requests use the ordinary cold-build path without a hidden full copy.
  - Risk/Migration: Opt-in only. Existing worktrees and installed apps are unchanged; a seed has its own storage cost and savings depend on the workload and number of consumers.
