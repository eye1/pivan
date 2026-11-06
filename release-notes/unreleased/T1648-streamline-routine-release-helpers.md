---
task: T1648
pr: pending
category: Changed
release_note_required: true
---

- T1648 — Routine release tooling now creates the final unsigned installer in one packaging pass while retaining pinned app signing, and provides a maintained artifact-only verifier instead of scratch verification scripts.
  - Technical: `--unsigned-installer` separates installer signing from app signing; `verify_release_artifact.py` checks extracted signature/certificate, versions, required payload, archived scripts and digest. Release cuts no longer generate bookkeeping entries in product notes.
  - Risk/Migration: use the updated release runbook. App signing, exact-source/build evidence, required CI and publication approvals remain unchanged; the verifier never installs or launches the app.
