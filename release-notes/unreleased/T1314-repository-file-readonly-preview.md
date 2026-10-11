---
task: T1314
pr: pending
category: Fixed
release_note_required: true
---

- T1314 — Inspect canonical repository files from Cockpit read widgets and Pi read-file links without outside-root errors. External inspection stays read-only, including when Sources is loaded; workspace opening and existing Sources editing are unchanged.
  - Risk/Migration: none. Repository preview access does not widen write or directory-browsing permissions.
