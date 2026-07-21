---
task: T662
pr: pending
category: Changed
release_note_required: true
---
- T662 — JSONL files now open inside Pivan like JSON files when they are within the preview limit, and internal file/image previews refuse files larger than 2 MiB with an in-app error instead of loading oversized content.
  - Risk/Migration: operators can still open unsupported file types with the system default app; oversized internal previews must be opened externally or reduced below the preview limit.
