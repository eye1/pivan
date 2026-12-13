---
task: T2132
category: Changed
release_note_required: true
---

- T2132 — Guided Create now asks once how the worker may use a credential you already have (for example a key file) when local smoke needs a real provider key or token, instead of planning for you to type it in during the smoke run.
  - Technical: Adds one "Ready to create (existing epic)" bullet to `src-tauri/harness-prompts/guided-create-task.md`; credential handling stays by reference only and is recorded in the packet.
  - Risk/Migration: none; existing packets are unchanged.
