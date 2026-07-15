---
task: T587
pr: pending
category: Fixed
release_note_required: true
---
- T587 — Kept the Sidebar Files tree stable and clickable while Pi sessions stream updates.
  - Technical: memoizes the controlled ProjectTreePanel boundary and stabilizes Files-tree callbacks so unrelated parent/Pi streaming renders do not churn the react-arborist tree.
  - Risk/Migration: none.
