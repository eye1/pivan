---
task: T0917
pr: pending
category: Changed
release_note_required: true
---

- T0917 — Give memory footprint collection more time to succeed and reduce toolbar collection load: both footprint timeouts are now 7.5 seconds, and the toolbar waits one minute after each response before refreshing again.
  - Technical: Initial toolbar collection remains immediate; on-demand diagnostics, cache lifetimes and footprint-only trend rules are unchanged. RSS fallback remains visible when footprint collection fails.
  - Risk/Migration: Automatic readings and recovery update less frequently; sequential primary/helper collection can take roughly 15 seconds plus overhead before the one-minute wait begins. No migration required.
