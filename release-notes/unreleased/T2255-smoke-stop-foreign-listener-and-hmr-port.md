---
task: T2255
category: Fixed
release_note_required: true
---

- T2255 — A disposable smoke stop no longer fails when only another task's process still holds one of its ports, and the smoke launcher's default HMR port no longer collides with a neighbouring task's dev port.
  - Technical: the launcher records `foreignEndpoints` (role, address, port, PID, command, cwd) for such a stop; `--hmr-port` now defaults to dev+1000 in `scripts/dev_smoke_launch.py` and the documented examples (`launch-dev.sh` and `vite.config.ts` keep dev+1).
  - Risk/Migration: none; listeners owned by the run, with an unreadable cwd, or running from the checkout or run directory still fail the stop.
