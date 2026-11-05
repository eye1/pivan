---
task: T1605
pr: pending
category: Added
release_note_required: true
---

- T1605 — Add one repository-owned `Required CI` completion check, preserving existing conditional validation and requiring every applicable job to succeed.
  - Technical: The always-run verdict checks classification, dependency results and complete current-attempt matrix jobs; missing or unknown evidence fails closed without another heavy test worker.
  - Risk/Migration: Requiring the new context in GitHub protection and removing installed duplicate applicability policy are separate transition steps. Existing installed helpers can still refuse changed workflow fingerprints; no protection change, installation or bypass is included.
