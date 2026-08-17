---
task: T804
pr: pending
category: Changed
release_note_required: true
---
- T804 — Cut over the canonical Pivan source repository defaults from `repohub-gui` to `eye1/pivan`.
  - Technical: Updates source checkout/worktree defaults, install/bootstrap docs, release helper defaults, and app links to the new `pivan` repo identity.
  - Risk/Migration: Existing local `repohub-gui` checkouts remain useful as legacy rollback/reference clones, but new source work should use `${PIVAN_REPOSITORIES_ROOT}/pivan` and `pivan-harness task-worktree --repo pivan`.
