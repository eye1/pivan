---
task: T829
pr: pending
category: Fixed
release_note_required: true
---
- T829 — Fixed OpenAI Codex browser login from Pivan so the transient Pi auth URL keeps its required OAuth parameters instead of opening a redacted, invalid sign-in request.
  - Technical: URL-free summaries and redacted status text are preserved; only the actionable live browser handoff link remains raw in memory.
  - Risk/Migration: none.
