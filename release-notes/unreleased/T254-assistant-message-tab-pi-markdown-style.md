---
task: T254
pr: pending
category: Fixed
release_note_required: true
---
- T254 — Made opened Assistant message tabs use the compact Pi markdown presentation so headings, lists, inline code, code blocks, and links match the nicer Pi panel style without changing normal Markdown previews.
  - Technical: applies the existing Pi markdown class only to `ai-message` preview tabs and keeps Markdown link button routing unchanged.
  - Risk/Migration: none.
