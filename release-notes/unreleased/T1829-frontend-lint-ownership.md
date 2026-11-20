---
task: T1829
pr: pending
category: Changed
release_note_required: true
---

- T1829 — Frontend contributors can add files inside declared features without duplicating ownership entries, while complete coverage and private/public import boundaries remain checked. New unsuppressed effect-state violations now fail lint; existing lifecycle synchronizations have specific local explanations without behavior changes.
  - Technical: Component-helper guidance names responsibility-appropriate feature layers; obsolete xterm and App handler-object checks are removed, retaining live view-handle and App React effect enforcement.
  - Risk/Migration: No app behavior, dependency, persisted format or native change; no release/install required for source delivery.
