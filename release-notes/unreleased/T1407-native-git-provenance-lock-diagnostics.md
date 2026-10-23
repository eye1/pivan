---
task: T1407
pr: pending
category: Fixed
release_note_required: true
---

- T1407 — Native Git operations now share managed operation records, and Git diagnostics distinguish historical index-lock errors from fresh lock observations without hiding unrelated sync blockers.
  - Technical: Read-only checkout/index observations retain bounded operation references, reject stale results, and label overlapping activity as candidates rather than proven lock holders. Live-holder inspection is currently unavailable.
  - Risk/Migration: No lock deletion, sync-policy change or automatic content publication. Source delivery requires a separately authorized compatible app update.
