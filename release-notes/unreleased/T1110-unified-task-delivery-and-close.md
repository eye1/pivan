---
task: T1110
pr: pending
category: Changed
release_note_required: true
---

- T1110 — Task publication, merge and close now use one structured delivery assessment. Completed work closes durably without first declaring a successful worker or waiting for native acknowledgment.
  - Fresh compatible tasks use schema3/journal2. Script-owned checks preserve failed history and remain applicable across legitimate Resume; real source, PR, CI, approval and Stop/Pause restrictions remain independent.
  - Closure is crash-retryable and survives supported evidence cleanup. Notification and an independently approved successor remain separate outcomes; missing channels cannot reopen a closed task or grant another launch.
  - Removed obsolete native check/recovery, delivered-source recovery, prose verdict and legacy phase/close execution paths, including the schema1-only automatic hosted-CI recovery grant/Resume engine. Structured CI observation and informational notifications remain; historical schemas, journals and receipts are readable, not executable authority.
  - Risk/Migration: ship the matching app/helper bundle. Source delivery does not install/restart the app, migrate live tasks or upgrade an in-flight worker; its installed-profile gates remain binding. Never downgrade new journals or closure receipts into historical fields.
