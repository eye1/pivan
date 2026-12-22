---
task: T2420
category: Changed
release_note_required: true
---

- T2420 — Release and release-candidate builds notify you when app signing starts, in case a macOS Keychain prompt is blocking the build.
  - Technical: `install-prod.sh` sends one background `pivan-harness notify`; a missing or failing notifier never affects signing.
