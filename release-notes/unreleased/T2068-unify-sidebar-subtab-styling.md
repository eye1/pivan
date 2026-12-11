---
task: T2068
category: Changed
release_note_required: true
---

- T2068 — AI Sessions Open and Pinned tabs now use the same subtle style as the Files Workspace, Sources and Built-ins tabs.
  - Technical: removed the AI Sessions-only `.files-subtab` border and focus overrides in `src/styles/70-pi-session-shell.css`; the Pin button focus colour is unchanged.
  - Risk/Migration: none.
