---
task: T1626
pr: pending
category: Fixed
release_note_required: true
---

- T1626 — Measure Last, Live and Output from matching text start/end intervals and text tokens only, including the wait for the first chunk. Thinking and tool traffic no longer contribute; insufficient receipt timing remains unavailable.
  - Technical: Preserve independent First and usage facts; keep legacy combined-rate snapshots separate from prospective text-only statistics.
  - The activity timing donut now labels its existing wait category Model wait.
