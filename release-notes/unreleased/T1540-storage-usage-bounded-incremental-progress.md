---
task: T1540
pr: pending
category: Fixed
release_note_required: true
---

- T1540 — Large-workspace storage estimates now make bounded progress across refresh cycles, including oversized directories, rather than repeatedly restarting at the same prefix. Shared blocks retain deterministic ownership without making unrelated verified rows partial.
  - Technical: Two bounded metadata sweeps validate transient coverage; filesystem or scratch-proof changes invalidate it conservatively. Scheduler distinguishes incomplete progress, stopping causes and shared-link uncertainty from actual execution errors. Files keeps unknown, retained and stale readings distinct.
  - Risk/Migration: No persistent index or filesystem mutation. Continuously changing or resource-limited scopes may remain incomplete; estimates are not atomic snapshots or reclaimable-space totals. No new permissions, cleanup operation or data migration.
