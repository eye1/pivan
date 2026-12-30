---
task: T2595
category: Changed
release_note_required: true
---

- T2595 — A worker that Duty or an epic assistant starts is now told which session started it, in its first prompt and the task trace, so it can accept that session's in-scope decisions without asking you to repeat them. Scope changes, gates and merge still need you.
  - Risk/Migration: applies to newly started workers; running ones keep their old prompt. Update the app and runtime together.
