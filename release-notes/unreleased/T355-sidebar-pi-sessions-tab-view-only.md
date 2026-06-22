---
task: T355
pr: pending
category: Changed
release_note_required: true
---

- T355 — The top-level Sidebar Pi Sessions tab now switches only the sidebar view; it no longer opens Cockpit Session or changes the active cockpit/editor/live-session state just because a live Pi session exists.
  - Technical: individual Pi session row clicks and explicit task-start launches still open Cockpit Session.
  - Risk/Migration: none.
