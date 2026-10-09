---
task: T1264
pr: pending
category: Changed
release_note_required: true
---

- T1264 — Automatic workspace Git sync now runs natively while Pivan is open, without depending on frontend timers or subscriptions.
  - Technical: Startup, periodic and watcher-triggered cleanup/pull share a bounded Rust owner; reconnecting restores current facts without starting another sync.
  - Risk/Migration: No preference or Git policy migration. Workspace Off and the explicit development opt-in remain required; admitted work finishes safely when turned off.
