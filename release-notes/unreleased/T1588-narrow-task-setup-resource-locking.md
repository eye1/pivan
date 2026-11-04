---
task: T1588
pr: pending
category: Fixed
release_note_required: true
---

- T1588 — Keep unrelated task scratch allocation and reuse concurrent, including during cleanup planning, instead of refusing setup behind a workspace-wide maintenance lock.
  - Technical: Short task-local transactions coordinate allocation with scratch deletion; temporary contention waits within a five-second budget and reports the actual resource with holder unknown.
  - Risk/Migration: Adopt matching allocator and cleanup consumers together after old operations settle; concurrent mixed-version scratch operations are unsupported. Existing registration and marker bytes remain unchanged.
