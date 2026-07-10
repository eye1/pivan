---
task: T540
pr: pending
category: Fixed
release_note_required: true
---
- T540 — Closed Pi sessions now reliably release late-registering RPC event subscriptions, and lifecycle memory diagnostics distinguish a stable post-close plateau from cross-instance WebKit helper contamination.
  - Technical: close evidence now includes session/activity/diff owners and footprint buckets; trend analysis compares the longest settle per cycle and rejects runs whose helper counts change.
  - Risk/Migration: none.
