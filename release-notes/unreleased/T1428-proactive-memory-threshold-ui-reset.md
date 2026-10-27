---
task: T1428
pr: pending
category: Added
release_note_required: true
---

- T1428 — Automatically refresh only the frontend above 2 GB of verified WebContent physical footprint when sessions are idle, or above 3 GB while work continues. Pending questions recover without answering or restarting workers.
  - Unsaved text, answers, attachments, dirty editors and open forms block both thresholds. Checkpoint acknowledgement, current-scope fencing and native-lifetime attempt suppression prevent unsafe/repeated refreshes; hiding the memory indicator does not disable the policy.
  - Risk/Migration: Containment does not guarantee WebKit memory reclamation or prevent OS termination. No draft persistence, forced GC, session-close action or native restart is added.
