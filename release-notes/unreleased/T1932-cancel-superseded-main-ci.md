---
task: T1932
category: Changed
release_note_required: true
---

- T1932 — A newer push to `main` now cancels older pending or running `main` CI, and the surviving run validates every change since the last `main` commit whose Required CI passed. Merge bursts no longer queue behind obsolete runs or leave changes from cancelled runs unvalidated.
  - Technical: `scripts/ci_path_classifier.py` finds the last green `main` run through the Actions API (`actions: read`) and checks ancestry; when it cannot, `main` runs every job. The step summary names the comparison base.
  - Risk/Migration: changes from `main` runs cancelled before this release are covered only if they come after the last green run.
