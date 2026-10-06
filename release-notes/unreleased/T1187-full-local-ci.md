---
task: T1187
pr: pending
category: Changed
release_note_required: true
---

- T1187 — Reduce full local CI waiting time without removing test scenarios or required checks.
  - Technical: Cap Vitest at eight isolated fork workers and distribute independent local-CI contract modules across the existing eight pytest workers with work-stealing scheduling. Keep local, Linux push and macOS nightly enrollment aligned.
  - Risk/Migration: Source-checkout test configuration only; no installed-app update or shared build-cache change is required. Explicit Vitest CLI overrides remain supported.
