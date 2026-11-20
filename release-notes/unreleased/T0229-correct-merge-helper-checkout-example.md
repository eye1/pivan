---
task: T0229
pr: pending
category: Fixed
release_note_required: true
---

- T0229 — The bundled merge guidance now shows the merge helper's local source-worktree `--repo` argument, so agents no longer retry with a GitHub `owner/name` value.
  - Technical: `rh-gh-git` → Merging now uses `--repo <source-worktree>` and distinguishes it from `gh --repo <owner/name>`; the CLI and merge safeguards are unchanged.
  - Risk/Migration: Guidance-only. Installed built-in guidance updates only after a separately authorized app/runtime install.
