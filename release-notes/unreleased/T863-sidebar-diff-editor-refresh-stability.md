---
task: T863
pr: pending
category: Fixed
release_note_required: true
---

- T863 — Sidebar diffs stay visible while refreshing, preserving scroll and text selection when the comparison is unchanged. Late reads no longer replace a newer file comparison or its notice.
- T863 — Cockpit Diff keeps an explicitly browsed edit and history page stable as new edits arrive; viewing the newest comparison still follows incoming changes, and switching files or sessions starts at the newest edits.
