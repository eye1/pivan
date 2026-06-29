---
task: T415
pr: pending
category: Fixed
release_note_required: true
---
- T415 — Fixed Hypa-enabled Pi RPC sessions so shell commands rewritten through Hypa can find the runtime package's `hypa` binary without requiring a global install.
  - Technical: Hypa-enabled launches prepend Pi's temporary runtime npm `.bin` directory to the child PATH while preserving the default disabled launch path.
  - Risk/Migration: none.
