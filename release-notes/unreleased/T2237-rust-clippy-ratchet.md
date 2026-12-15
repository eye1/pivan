---
task: T2237
category: Changed
release_note_required: true
---

- T2237 — Local and hosted Rust checks now use the same pinned tools and catch new lint findings without requiring old ones to be fixed first.
  - Developers preparing a checkout can install the pinned Rust tools with `rustup toolchain install` from the repository root.
