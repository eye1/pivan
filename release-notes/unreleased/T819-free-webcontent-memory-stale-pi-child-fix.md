---
task: T819
pr: pending
category: Fixed
release_note_required: true
---
- T819 — Fixed Free WebContent memory so stale app-owned Pi child processes are cleaned up and resnapshotted before they can block reclaim in an otherwise idle UI.
  - Technical: Explicit Pi RPC close now signals the owned child process, and About only attempts stale-child cleanup when there are no active sessions, displayed Pi tabs, or dirty editor tabs.
  - Risk/Migration: Real live Pi sessions and uncleaned child processes still block reclaim; no operator action required.
