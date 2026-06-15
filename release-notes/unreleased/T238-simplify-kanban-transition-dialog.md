---
task: T238
pr: pending
category: Changed
release_note_required: true
---
- T238 — Simplified the Kanban transition dialog by removing the Substate, Next action, Resume prompt, and Evidence inputs, leaving target lane, transition reason, and required return-pushback fields.
  - Technical: transition writeback now derives parser-compatible Substate values internally and preserves existing Handoff metadata, falling back to safe defaults only when older metadata is missing.
  - Risk/Migration: historical `kanban.md` Substate and Handoff fields remain parser-compatible; no migration required.
