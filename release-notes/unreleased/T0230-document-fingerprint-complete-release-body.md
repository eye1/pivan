---
task: T0230
pr: pending
category: Changed
release_note_required: true
---

- T0230 — The release runbook's publication step now shows one complete `release-body` command that generates the GitHub release body with the pinned certificate fingerprint and the self-signed app / unsigned installer / not-notarized caveats, so no manual fingerprint insertion is needed.
  - Technical: documentation only; the example passes the Signing contract's statement through the existing multiline `--signing-status` argument, reading the pin from that contract. No helper, API or signing-policy change.
  - Risk/Migration: none.
