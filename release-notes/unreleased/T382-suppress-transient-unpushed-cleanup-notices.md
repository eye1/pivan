---
task: T382
pr: pending
category: Fixed
release_note_required: true
---

- T382 — Suppressed one-off harness cleanup `Primary checkout has N unpushed commit(s)` guard errors and now shows a brief informational retry notice only when the condition persists across consecutive cleanup attempts.
  - Technical: generalizes the T377 transient harness-cleanup episode classifier to also cover the primary-checkout unpushed-commit guard from `align_primary_main_to_origin_preserving_worktree`; first matching failure is quiet, a consecutive matching failure shows one auto-dismissing info toast, success resets the episode. Backend refusal to move `main` over local commits is unchanged; non-matching cleanup failures remain persistent actionable errors.
  - Risk/Migration: none.
