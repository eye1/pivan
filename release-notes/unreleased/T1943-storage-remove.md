---
task: T1943
category: Added
release_note_required: true
---

- T1943 — `pivan-harness storage-remove` deletes only exact paths named from the storage report, after checking each one again, and the Storage widget re-measures right after. The **Clean up storage** session now uses both commands and still reports first and waits for exact paths.
  - Technical: removal holds the maintenance admission and the native storage-change lease (measured root stamped); worktrees use non-forced `git worktree remove` that keeps refs; `--dry-run` and `--json`; results are removed, kept, partial or absent with `df` before and after.
  - Risk/Migration: no cleanup periods change and there is no override; it refuses while a retention sweep runs.
