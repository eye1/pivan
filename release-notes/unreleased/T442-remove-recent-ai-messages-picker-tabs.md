---
task: T442
pr: pending
category: Removed
release_note_required: true
---
- T442 — Removed the `⌘⇧E` Recent AI messages picker and the standalone Assistant/Thinking message tabs it opened.
  - Technical: dropped the `aiMessagesPickerVisible` / `aiMessagesPickerIncludeThinking` UI prefs, the `aiMessageTabOpened` tabs action, the `ai-message` tab discriminant, the picker modal, the About shortcut row, and the picker-specific CSS. The Cockpit Latest AI browse view, the cockpit activity categories, the `deriveAiSessionContext` helpers, the Pi RPC thinking capture, and the thinking-level settings remain unchanged.
  - Risk/Migration: any operator muscle memory for the `⌘⇧E` shortcut, the Recent AI messages modal, or read-only Assistant/Thinking tabs must move to the Cockpit Latest AI view (⌘5 → AI Trace).
