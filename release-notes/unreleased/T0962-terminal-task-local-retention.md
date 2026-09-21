---
task: T0962
pr: pending
category: Added
release_note_required: true
---

- T0962 — Pivan checks Done and Cancelled task leftovers when a workspace opens and daily while it stays open, reclaiming eligible scratch and confidently owned, clean, merged worktrees after seven days without an AI session.
  - Safety: unknown terminal dates get a fresh seven-day grace period. Active, ambiguous, dirty, unmerged, legacy-unowned or unverifiable resources are retained; branches, primary clones and tracked documents are preserved. Idle Remote CI observation no longer recreates empty task scratch.
  - Risk/Migration: ignored local logs/screenshots and other scratch intentionally expire without archiving. Keep lasting evidence in tracked documents or committed artifacts. Requires a matching later app/runtime update; older or uncoordinated processes defer cleanup, and this change does not install, restart or release the operator app.
