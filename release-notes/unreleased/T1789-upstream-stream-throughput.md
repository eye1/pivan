---
task: T1789
pr: pending
category: Fixed
release_note_required: true
---

- T1789 — Restore useful Claude Code Output for source-qualified streams: the aggregate approximate rate of non-thinking text and raw tool arguments, not the latest call or a local replay burst. Missing, replayed and unmeasurable output remains unavailable.
  - Technical: Preserve upstream SSE chunk receipts through the exact pinned provider, keep matching token/time populations across calls and ordinary BPE refinement, and leave independent timing/liveness and unrelated-provider semantics unchanged.
  - Risk/Migration: No history migration, dependency upgrade or installed-runtime change. This is observed upstream streaming throughput, not exact remote compute speed or model-token accounting.
