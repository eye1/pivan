---
task: T2450
category: Fixed
release_note_required: true
---

- T2450 — Workspace sync now brings a diverged main back together and pushes it by itself, keeping your uncommitted and staged files, and a ticket that reached GitHub another way still gets its publication receipt.
  - Technical: unpushed commits may carry epic `trace.md` and are judged by their own changes; files staged by others no longer block ticket creation.
  - Risk/Migration: none. Unpushed `notes.md`, `repos.json` or epic prose changes still wait for a person.
