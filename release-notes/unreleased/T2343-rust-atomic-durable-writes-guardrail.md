---
task: T2343
category: Fixed
release_note_required: true
---

- T2343 — Session startup and guided task creation replace their support files without exposing partial writes. The Rust build check now flags new in-place writes to durable files.
