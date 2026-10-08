---
task: T1242
pr: pending
category: Fixed
release_note_required: true
---

- T1242 — Quiet Cockpit sessions retry unanswered state checks instead of silently disabling reconciliation. If runtime state cannot be confirmed, one visible diagnostic explains manual Stop/Escape recovery without replaying work.
  - Technical: Correlated, finite read-only probes reject stale or incomplete idle evidence and preserve active tools, questions and compaction.
  - Risk/Migration: No migration or automatic restart; source delivery does not establish the original incident cause.
