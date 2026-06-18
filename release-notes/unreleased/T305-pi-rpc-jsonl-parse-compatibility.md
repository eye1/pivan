---
task: T305
pr: pending
category: Fixed
release_note_required: true
---
- T305 — Prevent malformed Pi RPC tool-call streaming chunks from surfacing as visible JSONL parse errors in live Pi sessions.
  - Technical: malformed `message_update` / `toolcall_delta` JSON is treated as an internal skipped streaming update while non-streaming malformed JSON still reports parser errors.
  - Risk/Migration: none.
