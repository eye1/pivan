---
task: T474
pr: pending
category: Fixed
release_note_required: true
---
- T474 — Restored Pi session streaming listener ownership so Cockpit draft preservation no longer causes Pi RPC subscription churn during streamed responses.
  - Technical: Pi Harness runtime state is panel-owned again with stable RPC setters; async completion settling remains covered as protocol-level handling.
