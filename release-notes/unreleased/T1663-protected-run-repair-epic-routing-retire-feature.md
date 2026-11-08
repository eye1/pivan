---
task: T1663
pr: pending
category: Changed
release_note_required: true
---

- T1663 — Repair a specific failed protected CI run directly from Remote CI, explicitly choose its owning epic, and create/start one ordinary whole-run repair task—even for scheduled runs without an originating task receipt.
  - Technical: Fresh protected-run/catalog checks, immutable whole-run deduplication and existing publication/normal-Start safeguards retain uncertain outcomes. Historical Task Details and feature-repair creation/Start are retired; feature CI observation and foreground delivery remain unchanged.
  - Risk/Migration: Matching app/runtime adoption is required. Historical records are retained without migration or renewed launch consent; source delivery does not install or repair a live incident.
