---
task: T1034
pr: pending
category: Added
release_note_required: true
---

- T1034 — Add explicit, process-only Web Inspector opt-in under About diagnostics on macOS 13.3+ for Safari memory investigations, without restoring default context menus.
  - Technical: Uses the public native inspectability gate, off by default, with acknowledged enable/disable and a native-capture protocol.
  - Risk/Migration: Inspection may expose session text and secrets and adds overhead. Disable when finished; closing About does not disable access. Native timeline/heap capture and disable/detach were verified in an isolated release-mode fixture; this does not diagnose or fix a memory leak.
