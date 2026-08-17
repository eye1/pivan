---
task: T805
pr: pending
category: Removed
release_note_required: true
---
- T805 — Removed Pivan dictation support from the editor toolbar, About shortcuts, app menu, backend commands, and speech-recognition dependencies.
  - Technical: Deleted the frontend dictation hook/services/text injection path and the Rust cpal/Whisper backend module.
  - Risk/Migration: The microphone dictation shortcut is no longer available; no persisted data migration is required.
