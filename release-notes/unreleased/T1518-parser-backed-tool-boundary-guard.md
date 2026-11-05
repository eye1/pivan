---
task: T1518
pr: pending
category: Security
release_note_required: true
---

- T1518 — Add explicitly opt-in parser-backed tool-boundary checks and local historical replay, while keeping existing default enforcement unchanged.
  - Technical: Locked Bash WASM parsing, native-owned execution-context binding, canonical target checks, bounded advisory shadow comparison and fail-closed strict decisions. No AI authorization or historical command execution.
  - Risk/Migration: No default enrollment. Strict deliberately rejects unsupported commands/options and unresolved context; it is not an OS sandbox. Existing per-session off/on and independent cache-warming controls remain separate.
