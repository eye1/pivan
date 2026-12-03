---
task: T1950
category: Internal
release_note_required: true
---

- T1950 — Every `unsafe` call in the Rust backend now has its safety reason recorded in ADR 0005, and the backend guardrail fails CI when a file gains an unlisted `unsafe` call or the ADR lists one that no longer exists. A change to ADR 0005 alone also runs that check.
