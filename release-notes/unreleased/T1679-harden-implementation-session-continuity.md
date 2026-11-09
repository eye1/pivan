---
task: T1679
pr: pending
category: Fixed
release_note_required: true
---

- T1679 — Clarify that implementation sessions continue after preparation and progress updates instead of handing unfinished work back without a real blocker or decision.
  - Technical: Align bundled dispatcher instructions and the synchronous renderer; retain genuine stops, safety gates and conditional final reporting. Contract tests verify instructions, not future model obedience.
  - Risk/Migration: Requires a rebuilt/updated app for newly dispatched prompts; existing sessions are unchanged. No automatic continuation or relaunch is added.
