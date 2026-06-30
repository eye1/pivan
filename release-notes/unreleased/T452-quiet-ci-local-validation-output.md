---
task: T452
pr: pending
category: Changed
release_note_required: true
---

- T452 — Reduced low-signal RepoHub GUI local validation and CI command output so routine formatter/install/npm wrapper chatter is quieter while validation failures still surface.
  - Technical: adds Prettier cache/warn-level JS formatting scripts, quiet npm script invocations, and no-audit/no-fund npm installs where audit output is not part of validation coverage.
  - Risk/Migration: none.
