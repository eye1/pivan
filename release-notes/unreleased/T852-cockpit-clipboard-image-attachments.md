---
task: T852
pr: pending
category: Added
release_note_required: true
---
- T852 — Added clipboard image attachments to the Pi Session chat so operators can paste screenshots, review/remove pending images, and send text or image-only prompts through Pi RPC.
  - Technical: pasted image bytes are staged in temporary files and cleaned up after send, removal, or session cleanup while prompt activity stays content-redacted.
  - Risk/Migration: none.
