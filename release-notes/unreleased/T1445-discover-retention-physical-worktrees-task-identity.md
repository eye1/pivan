---
task: T1445
pr: pending
category: Fixed
release_note_required: true
---

- T1445 — Scheduled retention now discovers receipt-owned physical worktrees after task branch metadata, checked-out branches or repository labels change, instead of missing historical directories.
  - Technical: Bounded physical and registration inventory resolves exact workspace/task ownership before candidate-only lifecycle reads and fresh removal proofs; ambiguous, foreign, shared and replaced targets remain preserved.
  - Risk/Migration: The six-hour terminal retention policy and branch/history preservation are unchanged. No historical receipts are adopted or rewritten; installed behavior requires a later compatible app/harness update.
