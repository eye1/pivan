---
task: T748
pr: pending
category: Fixed
release_note_required: true
---
- T748 — Fixed Cockpit Session compact history rows so supported older entries hydrate original content from the durable Pi session file on demand instead of showing unavailable when recovery is possible.
  - Technical: Collapsing a hydrated compact row releases the full hydrated payload and reopens by rehydrating from the session file.
  - Risk/Migration: none.
