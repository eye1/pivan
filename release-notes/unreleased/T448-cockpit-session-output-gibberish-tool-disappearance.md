---
task: T448
pr: pending
category: Fixed
release_note_required: true
---
- T448 — Hardened Cockpit Session resume parsing so Pi history files preserve assistant/thinking text and tool calls across camelCase and snake_case Pi/Hypa block shapes.
  - Technical: Durable session activity loading now accepts `toolCall`, `tool_use`, and `tool-call` blocks, recognizes snake_case tool-result IDs/names, and treats text-like `content` fields as assistant/tool-result text when present.
  - Risk/Migration: none.
