---
task: T1396
pr: pending
category: Changed
release_note_required: true
---

- T1396 — Unchanged artifact backups avoid unnecessary local snapshot writes while retaining full content and fresh remote verification. All backup starts, including manual retries and failed attempts, are now spaced at least five minutes apart; hourly fallback remains unchanged.
  - Technical: Only files needing upload/replacement receive a private snapshot, verified before copying. Settings and Scheduler show the same five-minute policy.
  - Risk/Migration: No migration or configuration reset. Offline I/O savings do not guarantee a particular live Drive runtime; source delivery does not update the installed app.
