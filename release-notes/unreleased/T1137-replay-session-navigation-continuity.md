---
task: T1137
pr: pending
category: Fixed
release_note_required: true
---

- T1137 — New AI Session remembers the last valid epic across dialog reopening and app restart, and resets it when changing workspaces. Multiline Pi drafts regain their correct bounded height after session or rail navigation without another keystroke.
  - Risk/Migration: no session or transcript migration; malformed preferences are ignored without rewriting their bytes.
