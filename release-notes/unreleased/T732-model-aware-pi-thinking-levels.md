---
task: T732
pr: pending
category: Changed
release_note_required: true
---
- T732 — Pivan now verifies Pi thinking-level choices against the active model before applying App Settings defaults or per-session overrides, falling back to Pi default when capabilities are unavailable or unsupported.
  - Technical: Adds correlated `get_available_thinking_levels` RPC handling and preserves additive Pi levels such as `max` without a fixed Pivan vocabulary.
  - Risk/Migration: Existing saved thinking defaults remain stored but are skipped for incompatible models.
