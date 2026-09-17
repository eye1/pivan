---
task: T0936
pr: pending
category: Fixed
release_note_required: true
---

- T0936 — Safe standalone `printf` path displays no longer trigger false tool-boundary blocks when printing repository-root defaults. Filesystem operations alongside the display still receive boundary checks; shell evaluation, pipelines, redirections and ambiguous syntax remain outside this exception.
- T0936 — Boundary checks now distinguish a directly quoted awk regex-match operator from a home path and accept the standard repository-root setup followed by concrete repository references. Root setup support is deliberately limited to static local aliases and recognized read/display commands; broad, dynamic or opaque uses still block.
  - Risk/Migration: none; filesystem permissions and allowed roots are unchanged.
