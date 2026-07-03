---
task: T494
pr: pending
category: Fixed
release_note_required: true
---
- T494 — Replaced normal smoke screenshots with an in-app self-snapshot bridge path that renders RepoHub's DOM to PNG without macOS `screencapture`, Screen Recording permission, window IDs, or desktop visibility.
  - Technical: `capture-self` is available in production capture-only mode and the screenshot helper now writes PNGs through the app backend after frontend DOM rendering.
  - Risk/Migration: screenshots capture the app content area rather than native macOS window chrome.
