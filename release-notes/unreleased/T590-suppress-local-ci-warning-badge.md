---
task: T590
pr: pending
category: Changed
release_note_required: true
---
- T590 — Suppressed the Editor toolbar's scary local Check warning badge for recoverable/non-actionable warning-only states while keeping actionable repair failures visible.
  - Technical: the toolbar view model now marks non-actionable local-harness classifications as hidden instead of rendering `CI ⚠`; retained diagnostics/history and strict validation semantics are unchanged.
  - Risk/Migration: none.
