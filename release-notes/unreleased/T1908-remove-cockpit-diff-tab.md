---
task: T1908
category: Removed
release_note_required: true
---

- T1908 — The Cockpit **Diff** tab is gone. Use the **Git** tab for the task's branch changes; each `edit` and `write` in the Session feed still shows its diff under the tool call, live and after resume.
  - Technical: the diff-record store, per-session edit turns, the agent-diff editor tab, the native `pi-rpc:file-editing`/`file-edited` events and the resume `editEntries` projection are removed, along with their diagnostics fields. The memory export drops `agentDiff` and `indexedDiff`. Older sessions' inline diffs now count against the existing feed memory budget, so the oldest rows may collapse sooner.
  - Risk/Migration: edits to scratch and task files are no longer browsable in one place, and sessions without a task have no Diff tab to replace it. No stored data needs migration.
