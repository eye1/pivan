---
task: T374
pr: pending
category: Changed
release_note_required: true
---

- T374 — Sidebar numeric shortcuts `⌘1`–`⌘4` now toggle expand/collapse: they reveal and select the requested tab when the Sidebar is collapsed, switch tabs when it is visible on a different tab, and collapse the Sidebar when the requested tab is already active.
  - Technical: `useAppLifecycle.ts` reads `uiPrefs.sidebarView` and `uiPrefs.sidebarHidden` and dispatches `sidebarViewChanged`/`sidebarHiddenSet`; About dialog shortcut wording updated from "Show Sidebar …" to "Toggle Sidebar …".
  - Risk/Migration: none.
