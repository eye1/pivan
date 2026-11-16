---
task: T1763
pr: pending
category: Fixed
release_note_required: true
---

- T1763 — After you fork, start or switch a Pi conversation, requests to create a ticket from that conversation no longer wait 15 seconds and end in a vague "unknown". Until the app confirms the new conversation, the helper reports that delegation is unavailable and that nothing was sent. After confirmation, delegation works again with a fresh capability that carries no earlier Start or implementation consent. Requests sent before the change keep their original identity: the app records "not launched" only when that is proven, and a new `--observe` option checks a request without resubmitting it.
  - Technical: Native `create-revoked.json` marker plus generation-fenced, Pi-response-confirmed renewal into a delegation-only task-start channel linked from the revoked origin. Revoked-origin settlement preserves launching/uncertain. Creator operations route per origin; pending aggregation is isolated per origin; frontend claim isolation and settlement-based warnings. Protocol version unchanged.
