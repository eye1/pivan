---
task: T0986
pr: pending
category: Fixed
release_note_required: true
---

- T0986 — Keep the next provider sign-in prompt visible when it arrives before the previous response is acknowledged; late responses no longer overwrite completed or cancelled sign-in state.
  - Technical: Framework-free Rust auth capabilities separate coordination from native processes and GUI delivery, preserving Pi-owned credentials, with fixture-only lifecycle and prompt-correlation regression coverage.
  - Risk/Migration: No authentication method, credential migration or operator setup change.
