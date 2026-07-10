---
task: T551
pr: pending
category: Changed
release_note_required: true
---
- T551 — Completed the Pivan technical identity migration so development and production executables, package metadata, runtime artifacts, persisted preferences, and current documentation consistently use Pivan naming.
  - Technical: Adds one-way migration from legacy browser preference keys and bounded detection for legacy executable/process artifacts while retaining the unchanged `repohub-gui` repository identity.
  - Risk/Migration: Existing preferences migrate automatically on first read; old and new Pivan builds should not be run concurrently during upgrade.
