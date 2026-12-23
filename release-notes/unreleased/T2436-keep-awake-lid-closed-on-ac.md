---
task: T2436
category: Added
release_note_required: true
---

- T2436 — Keep-awake now covers a closed lid on AC power: working sessions continue, and the Mac sleeps again when the hold ends or the power is unplugged.
  - Technical: a helper process of the Pivan binary sets the undocumented macOS lid-sleep switch and clears it on release, AC loss, signals and app exit.
  - Risk/Migration: best effort. macOS can change the switch or clear it itself; other apps that use it are cleared too. Restart the Mac if it will not sleep. No migration.
