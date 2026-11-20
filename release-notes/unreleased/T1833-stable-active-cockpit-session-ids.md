---
task: T1833
pr: pending
category: Fixed
release_note_required: true
---

- T1833 — Cockpit and Kanban no longer re-render each time another Pi session streams text or thinking: the list of connected sessions they watch now stays the same object until a session connects, disconnects, is registered or removed, or the order changes.
  - Technical: `selectActivePiRpcCockpitSessionIds` keeps its previous result while the ordered cockpit IDs are equal (`shallowEqual` result check). In the T1827 two-session jsdom profiler workload, Cockpit update commits dropped from 50 to 0 per run; this is not a native latency measurement.
  - Risk/Migration: none; connection, Resume and ordering behavior is unchanged.
