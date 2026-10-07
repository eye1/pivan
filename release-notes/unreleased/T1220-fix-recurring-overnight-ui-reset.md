---
task: T1220
pr: pending
category: Changed
release_note_required: true
---

- T1220 — Add bounded production diagnostics for recurring unattended UI resets: logs identify the app build, native boot and document replacement, actual macOS sleep/wake and app visibility events, plus five-minute native liveness observations.
  - Technical: private lifecycle journal v2 retains two 1-MiB generations across restarts without session content, paths or credentials. Existing v1 records age out through normal rotation.
  - Risk/Migration: investigative logging, not a confirmed reset fix; session recovery and WebContent crash fallback are unchanged. New evidence becomes available only after installing a release containing this change.
