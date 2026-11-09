---
task: T1684
pr: pending
category: Removed
release_note_required: true
---

- T1684 — Removed artifact backup completely: automatic and manual transfers, Settings, status/reconnect controls, Scheduler row, AI setup help, and both backup CLI commands. No replacement backup is supplied.
  - Risk/Migration: Existing artifacts, catalogs, remote backups and credentials remain untouched; private ignore protections remain. Old backup settings are left unread, not deleted. Source delivery does not disable an old installed/running app or CLI; compatible adoption is separate. Reverting to an older binary can resume its saved enabled backup setting.
