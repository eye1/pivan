---
task: T1951
category: Security
release_note_required: true
---

- T1951 — Opening files and collecting memory diagnostics on macOS no longer rely on shell PATH lookup. CI checks always record a UTC timestamp, and contributor checks reject changes that could expose provider login secrets through debug output or serialization.
