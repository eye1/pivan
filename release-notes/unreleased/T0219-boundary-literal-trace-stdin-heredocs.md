---
task: T0219
pr: pending
category: Fixed
release_note_required: true
---

- T0219 — The tool boundary guard no longer refuses documented `pivan-harness trace append --stdin` bodies that contain literal approximations such as `(~247 MB)`.
  - Technical: Only the body of one single-quoted heredoc feeding a proven canonical task-trace append is treated as data; the header, redirects, terminator and adjacent commands stay checked, and strict mode remains independent.
  - Risk/Migration: none; unquoted or unproven heredocs, and real home or privacy-root operations, are still blocked.
