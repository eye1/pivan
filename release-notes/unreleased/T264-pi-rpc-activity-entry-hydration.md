---
task: T264
pr: pending
category: Added
release_note_required: true
---
- T264 — Added on-demand expansion for compacted Pi RPC activity-feed entries so older assistant, thinking, tool-use, and tool-result rows can show their original content without keeping full histories in memory by default.
  - Technical: compact rows now carry durable Pi session JSONL references, hydrate a single targeted entry through a Tauri command, and cache hydrated content in the current GUI session.
  - Risk/Migration: older compact rows without durable hydrate metadata remain compact and show an unavailable state instead of guessing.
