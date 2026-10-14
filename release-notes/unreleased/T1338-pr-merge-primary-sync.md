---
task: T1338
pr: pending
category: Added
release_note_required: true
---

- T1338 — A new foreground `task-pr-merge` command merges an explicitly checked PR and safely fast-forwards its primary checkout by default; `--skip-main-sync` intentionally leaves the primary unchanged.
  - Technical: Exact repository/head/base checks, provider-confirmed merge, conservative clean-primary synchronization and independent JSON merge/sync results preserve partial failures and already-merged recovery. Existing unattended delegation is unchanged.
  - Risk/Migration: Requires later compatible installer adoption; source delivery does not upgrade the running harness. Dirty, off-base, ahead or divergent primaries are preserved for explicit reconciliation. No background sync, install or cleanup is performed.
