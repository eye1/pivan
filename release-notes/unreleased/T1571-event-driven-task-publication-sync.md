---
task: T1571
pr: pending
category: Changed
release_note_required: true
---

- T1571 — Created tasks and consented implementation handoffs synchronize through private native notifications instead of polling every idle session. Scheduler now clearly shows quiet-turn status checks; creation/handoff warnings remain with the originating session.
  - Technical: Durable validated publication-v1 receipts, explicit acknowledgment, bounded recovery, reset exclusions and existing consent/claim controls are preserved. Portable notification coalescing filters read-access noise before queue admission and retains errors/rescans when saturated, preventing lost directory-replacement signals.
  - Risk/Migration: The new notification/acknowledgment path requires the matching app bundle. Older apps retain their polling behavior; standalone CLI publication is unchanged. Source delivery does not install or restart Pivan.
