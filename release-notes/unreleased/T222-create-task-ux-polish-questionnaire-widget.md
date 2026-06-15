---
task: T222
pr: pending
category: Changed
release_note_required: true
---

- T222 — Simplified the Create task intake dialog and added a Pi session questionnaire widget so structured clarification questions can be answered in the GUI when the questionnaire tool appears in Pi RPC activity.
  - Technical: removes the redundant start-confirmation checkbox and visible pre-session contract block, closes the modal after successful Pi session start, parses questionnaire-style payloads, renders RepoHub-owned questionnaire protocol messages without calling the native Pi questionnaire tool, lets questionnaire entries open in a larger answer dialog, sends collected answers back to Pi as a normal message, keeps fallback UI focused on the questions instead of showing native tool errors, and trims guided prompt context so it references workspace counts/selected epic files instead of embedding the full epic/task list.
  - Risk/Migration: none.
