---
task: T0906
pr: pending
category: Changed
release_note_required: true
---

- T0906 — Pivan 0.1.36 ships with the app self-signed using the persistent local `Codexa Pivan` code-signing certificate.
  - Risk/Migration: The installer PKG is unsigned and the release is not notarized. This certificate is not Apple-issued; the signature does not establish Apple-verified publisher identity or remove Gatekeeper warnings. No system-wide trust or security-policy changes are required by this release.
