---
task: T512
pr: pending
category: Changed
release_note_required: true
---
- T512 — Rebranded the active product, installer/setup guidance, and current operator-facing surfaces to Pivan while replacing hardcoded owner-specific clone/release examples with neutral placeholders.
  - Technical: updates app metadata, setup/readiness copy, scripts, tests, workspace scaffold templates, and Pivan-prefixed environment/log/storage identifiers where safe.
  - Risk/Migration: repository/package path literals such as `repohub-gui` remain intentionally unchanged until a separate repository rename; legacy historical release-note entries are unchanged.
