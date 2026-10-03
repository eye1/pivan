---
task: T1126
pr: pending
category: Removed
release_note_required: true
---

- T1126 — Remove the separate recovery-record checker and mandatory retry-permission ledger. Agents now judge bounded repairs from actual logs and record concise rationale in normal task state.
  - Technical: Existing command evidence, failed/incomplete/stale delivery gates, final validation, independent smoke, Stop/Pause, explicit limits and native consent remain intact; no replacement recovery engine is added.
  - Risk/Migration: Retain historical ledgers and saved restrictions. Source delivery does not install the app/runtime or retrofit in-flight workers; selected-workspace guidance alignment and normal installer adoption remain separate.
