---
task: T836
pr: pending
category: Added
release_note_required: true
---

- T836 — Added a copyable hover/focus details surface to the Editor toolbar status indicators, with a Copy control for the exact multiline diagnostic text.
  - Technical: Adds a shared `CopyableStatusTooltip` component used by the Git divergence, network availability, local Check/CI, remote CI, and memory indicators; replaces native `title` tooltips on those triggers while preserving labels, ARIA status semantics, and click actions.
  - Risk/Migration: frontend-only UX change; no migration or data-shape impact.
