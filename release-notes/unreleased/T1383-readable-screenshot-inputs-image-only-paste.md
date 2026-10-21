---
task: T1383
pr: pending
category: Fixed
release_note_required: true
---

- T1383 — Pasted screenshots no longer insert accompanying clipboard paths or prose into Pi chat or Create task. Existing draft text and text-only paste are preserved.
  - Technical: Ordinary chat images now include session-owned readable local sources for verified, on-request task-scratch retention; guided creation keeps its stronger per-ticket retention contract. Human history and operator-consent recording stay separate from generated source context.
  - Risk/Migration: Sources are local-only and temporary, not restart-durable. Retained task-scratch copies still expire under existing cleanup; no images are committed or uploaded.
