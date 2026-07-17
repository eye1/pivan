---
task: T635
pr: pending
category: Removed
release_note_required: true
---
- T635 — Removed the experimental Pi Hypa safe-tools mode from App Settings and all new GUI-started Pi sessions; sessions now launch through the single supported plain Pi RPC path.
  - Technical: removed the frontend preference, TypeScript/Tauri launch flag, runtime package attachment, native process environment branches, and named historical tool compatibility.
  - Risk/Migration: existing browser storage keys are left inert; historical release records and retained PR screenshots remain as audit evidence.
