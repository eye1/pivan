---
task: T1798
pr: pending
category: Changed
release_note_required: true
---

- T1798 — Repository catalogs now use strict versioned `repos.json` throughout source setup, epic creation, prompts and CI consumers, preserving existing saved-CI decisions and advisory targets.
  - Technical: Native and frontend monitoring now accept compact-v2 no-CI records without the removed descriptive metadata; CI admission rules are unchanged.
  - Risk/Migration: Breaking format, with no fallback or automatic conversion. Add JSON catalogs beside `repos.md`, install the compatible app/runtime, reconcile intervening edits, then remove the Markdown catalogs and update live references. Source delivery does not install the app or migrate other workspaces.
