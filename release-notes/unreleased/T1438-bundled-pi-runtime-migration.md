---
task: T1438
pr: pending
category: Changed
release_note_required: true
---

- T1438 — Upgrade Pivan's bundled Pi runtime from 0.87.1 to exact stable 1.5.0 while retaining Node 22 support, explicit bundled resources and the existing background-spending guard.
  - Technical: Keep JSONL/RPC settlement and v3 history contracts; add exact-package guard, resource, saved-session and compatibility probes. No automatic settings or credential migration.
  - Risk/Migration: Azure's provider ID is now `azure`; users of `azure-openai-responses` must explicitly migrate their Pi configuration. Custom Kimi Coding base URLs need `/v1`. Upstream compaction summaries now use the model output limit, which can change compaction cost. Built-in MCP/codemode/llama.cpp discovery stays disabled in Pivan. No app installation or release is performed by this source change.
