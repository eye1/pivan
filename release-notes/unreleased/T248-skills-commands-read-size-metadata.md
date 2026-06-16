---
task: T248
pr: pending
category: Changed
release_note_required: true
---
- T248 — Updated the cockpit “Skills & commands read” widget to show exact read-size metadata for detected skill and slash-command docs.
  - Technical: derives line/character/byte metadata from actual successful read tool results before read content is omitted from activity history.
  - Risk/Migration: none.
