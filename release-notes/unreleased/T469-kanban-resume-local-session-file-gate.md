---
task: T469
pr: pending
category: Fixed
release_note_required: true
---
- T469 — Kanban Resume now only shows the `resume available` badge and Resume action when the preserved Pi session file exists on the current machine.
  - Technical: the Resume click path revalidates the local session file before starting a replacement Pi RPC session.
  - Risk/Migration: interrupted runs created on another machine no longer appear resumable until their Pi session file is available locally.
