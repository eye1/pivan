---
task: T1122
pr: pending
category: Fixed
release_note_required: true
---

- T1122 — Manual Sources worktree removal can now exclude unrelated completed historical null-branch records using verified exclusive ownership, without editing historical task metadata.
  - Technical: Confirmation binds the reference catalog and historical proof, with fresh checks immediately before ordinary Git removal. Active/unknown records, concrete conflicts, aliases and unavailable ownership still refuse; receipt-less verification and automatic retention remain conservative.
  - Risk/Migration: No metadata migration or automatic deletion. Installed apps need matching app/helper delivery; this source change does not update the installed app.
