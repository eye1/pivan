---
task: T1327
pr: pending
category: Added
release_note_required: true
---

- T1327 — Newly created workspaces include an ignored scratch-only Spotlight marker at `tmp/.metadata_never_index`.
  - Technical: Creation rejects redirected scratch paths and marker collisions without overwriting data; earlier scaffold artifacts remain available after an error. Clone/open/select do not backfill existing workspaces.
  - Risk/Migration: Best-effort macOS hint only; modern Spotlight exclusion and reduced CPU use are not guaranteed, and scratch scanning as the cause of CPU activity is unproven. Installed adoption requires a later rebuilt/released app.
