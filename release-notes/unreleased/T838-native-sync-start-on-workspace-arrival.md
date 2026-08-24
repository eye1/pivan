---
task: T838
pr: pending
category: Fixed
release_note_required: true
---
- T838 — Fixed native harness/control sync startup so an idle app begins the startup sync and scheduled refresh path after the selected workspace finishes loading.
  - Technical: The listener lifecycle now reacts to workspace-root arrival instead of relying only on the root present during app mount.
  - Risk/Migration: none.
