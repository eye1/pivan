---
task: T612
pr: pending
category: Changed
release_note_required: true
---
- T612 — Narrowed routine push CI so frontend-only, Rust-only, and harness-only changes run only their relevant heavyweight job sets while ambiguous workflow/dependency/config/script changes continue to fail closed to the full guardrail set.
  - Technical: adds a tested path classifier that emits separate Node, Rust, and harness CI gates while preserving docs/release-note-only lightweight validation.
  - Risk/Migration: workflow, dependency, config, script, and unknown path changes still run all heavyweight CI jobs to avoid hidden guardrail reduction.
