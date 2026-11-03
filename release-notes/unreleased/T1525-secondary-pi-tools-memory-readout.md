---
task: T1525
pr: pending
category: Added
release_note_required: true
---

- T1525 — The memory tooltip now shows a separate Pi + tools physical-footprint aggregate, with its own age and availability. It is explicitly excluded from the toolbar total and history.
  - Technical: Bounded read-only sampling covers this app's Pi roots and attached tools; incomplete or changing trees show unavailable rather than a partial total.
  - Risk/Migration: none; no new polling service or process-management action.
