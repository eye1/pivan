---
task: T443
pr: pending
category: Added
release_note_required: true
---
- T443 — Added a local-first Create new workspace flow that scaffolds a fresh RepoHub workspace from app-maintained templates, initializes local git without a remote, and blocks workspace switching/creation while GUI Pi sessions are active.
  - Technical: includes embedded scaffold assets plus startup wizard and App Settings controls.
  - Risk/Migration: existing select and clone workspace paths remain available.
