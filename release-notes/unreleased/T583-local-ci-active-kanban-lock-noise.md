---
task: T583
pr: pending
category: Fixed
release_note_required: true
---
- T583 — Local harness Check now treats normal active Kanban task locks and in-flight repository/PR metadata churn as recoverable warnings instead of failed CI.
  - Technical: Keeps strict terminal validation and explicit unsafe-lock failures while adding local-check-only diagnostics for active locks, active metadata drift, and stale installed-runtime noise-policy skew.
  - Risk/Migration: Operators may need to update/install the bundled Pivan harness runtime before the GUI observes the new local-check noise policy.
