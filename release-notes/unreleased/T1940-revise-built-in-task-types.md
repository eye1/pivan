---
task: T1940
category: Changed
release_note_required: true
---

- T1940 — Create task now shows every task type with a capital letter and adds Improve architectural guardrails and a built-in Dependency audit; Improve documentation now aims at less documentation.
  - Technical: Increase test coverage is removed; Improve architectural guardrails turns prose-only rules into failing checks; Dependency audit is built in for every epic; the `documentation` skill treats budgets as binding where a repository enforces them.
  - Risk/Migration: `taskType: increase-test-coverage` is now rejected.
