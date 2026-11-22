---
task: T1847
pr: pending
category: Internal
release_note_required: true
---

- T1847 — Rust unit tests and their helpers now live in owner-local test files. The existing backend check tells contributors where to move newly embedded test code without changing how Cargo discovers the tests.
