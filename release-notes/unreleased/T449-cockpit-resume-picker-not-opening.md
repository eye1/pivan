---
task: T449
pr: pending
category: Fixed
release_note_required: true
---
- T449 — Fixed Cockpit Session live Pi stream rendering and `/resume` picker reliability by preventing Pi RPC event listeners from resubscribing on every streamed chunk.
  - Technical: Stabilized the Pi Harness input-draft setter passed into runtime state so parent draft callback identity changes do not recreate Pi RPC event setter objects and tear down active listeners mid-stream.
  - Risk/Migration: none.
