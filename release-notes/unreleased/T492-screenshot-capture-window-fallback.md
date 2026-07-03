---
task: T492
pr: pending
category: Fixed
release_note_required: true
---
- T492 — Made app-owned screenshot capture more resilient by falling back from macOS window-ID capture to a bounded window-rectangle capture when `screencapture -l<windowId>` fails to produce a valid PNG.
  - Technical: the helper now passes target window bounds to the RepoHub capture bridge and reports the capture method plus attempted commands in diagnostics.
  - Risk/Migration: Screen Recording permission is still required for the stable RepoHub app; this only recovers window-ID rendering failures after permission is available.
