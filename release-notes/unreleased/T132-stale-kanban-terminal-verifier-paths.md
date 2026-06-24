---
task: T132
pr: pending
category: Fixed
release_note_required: true
---
- T132 — Fixed stale root-level script paths so Kanban task-run prompts, generated-summary sync, and first-run harness validation point at the post-T122 `scripts/agent/` layout instead of the removed root-level `scripts/` paths.
  - Technical: Updated `kanbanDispatcherPrompt.ts` terminal verifier command, `git_ops.rs` `run_sync_progress` caller + report string + test fixture, `prerequisite_ops.rs` harness-validation script path, and `docs/checklist-schema.md`. Focused `kanbanScheduler.test.ts` now asserts the canonical path and rejects the stale root-level verifier path. Backward-compatibility workspace detectors and historical stub-text matchers were intentionally left as fallbacks.
  - Risk/Migration: none. Workspace root detection still accepts older layouts via the existing `scripts/agent`/`.agents/commands`/`scripts/rh-checklist.py` fallback chain.
