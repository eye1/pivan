---
task: T1940
category: Changed
release_note_required: true
---

- T1940 — Create task now offers six consistently capitalized types: Friction scan, Improve code abstraction/refactoring, Improve documentation, Improve architectural guardrails, Optimize CI and Dependency audit.
  - Technical: Increase test coverage is removed; Improve documentation now aims at less, bounded documentation; Improve architectural guardrails turns prose-only rules into failing checks; Dependency audit is built in for every epic; the `documentation` skill treats budgets as binding where a repository enforces them.
  - Risk/Migration: `taskType: increase-test-coverage` is now rejected.
