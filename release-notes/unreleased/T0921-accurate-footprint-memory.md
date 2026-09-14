---
task: T0921
pr: pending
category: Fixed
release_note_required: true
---

- T0921 — Memory readings now use verified Pivan-owned WebContent and native physical footprint, excluding unrelated WebKit apps. Failed readings retain a visibly stale last-good value with its age, or show `?` when none exists; resident-size fallback is removed.
  - Technical: Bounded launchd PID-domain discovery and public process-resource counters replace age-based ownership and the pipe-blocking footprint subprocess. Birth/service identity checks reject incomplete or replaced cohorts; helper failures remain independent.
  - Risk/Migration: Memory diagnostic exports, retention reports and lifecycle profiles move to footprint-only v2 schemas. Resident-size fields/ranking are removed; unavailable measurements are null. External consumers must migrate. No startup, release or installation change.
