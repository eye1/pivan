---
task: T1035
pr: pending
category: Added
release_note_required: true
---

- T1035 — Capture and analyze native Web Inspector memory snapshots from a bounded, explicitly authorized CLI without restarting the inspected Pivan app.
  - Technical: Adds guarded Safari Accessibility automation, actual A/B/C graph validation, private versioned receipts, shallow comparisons, footprint correlation, cancellation and acknowledged cleanup. Native exports pause/resume recording; gaps and automatic snapshots are explicit.
  - Risk/Migration: Requires manual native inspection opt-in and effective Accessibility/event-posting permissions on the validated macOS/Safari version. Raw heaps stay local. No retained-size/root-path guarantee, production control expansion or automatic permission change.
