---
task: T414
pr: pending
category: Added
release_note_required: true
---
- T414 — Added an opt-in App Settings toggle that launches new GUI Pi RPC sessions with pinned third-party `npm:@hypabolic/pi-hypa@0.1.6` runtime compression attached.
  - Technical: the default launch path remains `pi --mode rpc`; the experimental path uses runtime `-e` package attachment and skips Hypa's user-level CLI shim install.
  - Risk/Migration: default off; existing sessions are unchanged.
