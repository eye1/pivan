---
task: T1431
pr: pending
category: Fixed
release_note_required: true
---

- T1431 — Task finalization no longer inventories unrelated ignored scratch while holding the Git index lock, and routine successful inspection traffic no longer repeatedly crowds out useful causal Git diagnostics.
  - Technical: Preserve global cross-boundary move evidence, owned ignored-content checks, byte durability, pre-write revalidation and writer exclusion. Canonical diagnostics prioritize helper intervals, mutations, failures and incomplete/unknown observations within the existing private count, age and lease limits.
  - Risk/Migration: Requires compatible installed runtime/app adoption; source delivery does not install or restart anything. Historical stale-lock creator remains unresolved. No automatic lock deletion, process termination or guaranteed retention window is added.
