---
task: T730
pr: pending
category: Changed
release_note_required: true
---
- T730 — Pi readiness now separates model catalog availability from local provider authentication, using Pi auth-check diagnostics without refreshing or displaying credentials.
  - Technical: automatic readiness invokes a single unambiguous `pi auth check --json --no-refresh` target and keeps provider/model/status/reason/auth-type facts secret-safe.
  - Risk/Migration: normal operators receive the change in a later released installer/reinstall; no credential migration or release publication is included.
