---
task: T0242
category: Changed
release_note_required: true
---

- T0242 — Agents diagnosing a failed CI job while other jobs in the same run are still running now read that job's failed-step log with the supported per-job `gh run view --job` command, instead of waiting for the whole run or using an unsafe escape-sequence flag.
  - Technical: `gh-git` Diagnosing CI failures adds the per-job route beside the whole-run `--log-failed` command; no `--allow-escape-sequences` guidance.
  - Risk/Migration: none.
