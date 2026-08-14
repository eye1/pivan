---
task: T784
pr: pending
category: Changed
release_note_required: true
---
- T784 — Defaulted unified installer signing to the app signing identity when no separate installer identity is supplied.
  - Technical: `package-unified-installer-pkg.sh` and `release_full.py publish` now report the effective fallback identity in config/dry-run summary evidence while preserving explicit installer overrides and `--no-sign` behavior.
  - Risk/Migration: public no-warning distribution still requires proper Developer ID Application and Developer ID Installer signing plus notarization/stapling.
