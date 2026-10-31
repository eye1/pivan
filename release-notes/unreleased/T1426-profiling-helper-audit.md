---
task: T1426
pr: pending
category: Changed
release_note_required: true
---

- T1426 — Consolidated memory profiling into the reusable guide and audited the existing helper scripts instead of retaining a task-specific documentation page.
  - Memory workload templates now require explicit target identity, workload authorization and fresh private output; bridge requests have finite time/response bounds. Reports use v3 projected data with unknown counters preserved, corrected cache/idle bookkeeping and current Cockpit tab readback.
  - Risk/Migration: Existing invocations must supply the new admission arguments; v2 report consumers must adapt. Native Safari automation compatibility is unchanged—no new live profiling, permission or app-runtime behavior is introduced.
