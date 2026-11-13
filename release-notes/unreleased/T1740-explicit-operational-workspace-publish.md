---
task: T1740
pr: pending
category: Added
release_note_required: true
---

- T1740 — Agents can explicitly commit and verify publication of operator-approved exact-file non-code workspace maintenance without a separate maintenance task or PR.
  - Technical: `workspace-publish` isolates selected whole working files, preserves unrelated staging, refuses unpublished ancestry and supports observation/recovery of the original commit after a partial outcome.
  - Risk/Migration: Automatic sync and existing GUI commits are unchanged. Source, configuration and policy/safety changes retain their normal gates; hooks and repository protections still bind. Compatible installation is separately required; no historical migration or cleanup occurs.
