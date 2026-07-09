---
task: T526
pr: pending
category: Added
release_note_required: true
---
- T526 — Added a New Pi Session mode chooser so the editor toolbar and `⌘⇧N` can start a plain session, open the existing resume picker, or launch an epic-focused assistant with optional per-session model/thinking overrides.
  - Technical: resume mode reuses the existing Pi RPC `list_sessions` picker after overrides/defaults are applied, while epic assistant sessions get an epic label/name and a policy-preserving initial prompt.
  - Risk/Migration: none.
