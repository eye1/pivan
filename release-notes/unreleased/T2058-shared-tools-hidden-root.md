---
task: T2058
category: Changed
release_note_required: true
---

- T2058 — Shared tool environments now live in a hidden, Git-ignored `.tools/` workspace folder that Spotlight skips, so dependency installs no longer keep `mds` busy while task outputs in `artifacts/` stay searchable.
  - Technical: New workspaces get `.tools/`; `pivan-harness bootstrap` creates it and `doctor` reports a missing or unignored `.tools/` and leftover `artifacts/tools/` entries. Storage cleanup always keeps `.tools/`. Task worktree setup no longer writes `.metadata_never_index`, which Spotlight ignores.
  - Risk/Migration: Existing workspaces move their tools by hand, as `docs/workspace-artifacts.md` describes; add `/.tools/` to the workspace `.gitignore` first.
