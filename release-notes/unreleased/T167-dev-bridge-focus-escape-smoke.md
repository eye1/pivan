---
task: T167
pr: pending
category: Added
release_note_required: true
---

- T167 — Full dev-bridge smoke can focus selector-addressed elements and send synthetic Escape without macOS Accessibility permissions or temporary source drivers.
  - Technical: Focus reports observed focus; Escape reports event delivery, with separate UI assertions. Both commands remain blocked in production capture-only mode.
  - Risk/Migration: none; additive smoke-only commands, not native keyboard automation.
