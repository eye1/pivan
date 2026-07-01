---
task: T463
pr: pending
category: Fixed
release_note_required: true
---
- T463 — Fixed the macOS installer Pi setup path so a missing Pi CLI is installed into a RepoHub-owned prefix with a `/usr/local/bin/pi` wrapper for normal new Terminal sessions.
  - Technical: prerequisite setup now verifies `pi` from the console user's login shell, avoids overwriting non-RepoHub `/usr/local/bin/pi`, and keeps Pi auth/model configuration operator-owned.
  - Risk/Migration: if `/usr/local/bin/pi` is occupied by another file, setup defers with log guidance instead of replacing it.
