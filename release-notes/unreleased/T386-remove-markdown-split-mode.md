---
task: T386
pr: pending
category: Removed
release_note_required: true
---
- T386 — Removed the side-by-side "split" markdown editor mode; markdown files now offer only Source and Preview modes.
  - Technical: Dropped the `MarkdownMode` `"split"` literal, the editor-to-preview scroll-sync handler, the `.markdown-layout.split` CSS, and the `isMarkdownSplitMode` helper. Per-tab preview scroll restore is preserved.
  - Risk/Migration: none. Markdown mode state is session-scoped (the tabs slice is not persisted to localStorage) and the narrowed `MarkdownMode` type prevents new `"split"` dispatches at compile time.
