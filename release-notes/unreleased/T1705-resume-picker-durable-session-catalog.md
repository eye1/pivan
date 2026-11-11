---
task: T1705
pr: pending
category: Changed
release_note_required: true
---

- T1705 — Resume session-name search now uses a durable catalog rather than rereading accumulated conversation contents. Browsing, all-session search, 100-row pages and Already open protection stay intact.
  - Technical: An explicitly loaded Pi extension publishes per-file metadata; a restart-safe one-time import preserves legacy names and unnamed fallbacks. Ordering and displayed recency use filesystem activity time.
  - Risk/Migration: The first import reads existing histories without rewriting them. A failed metadata write is reported and can leave a stale name until a later successful rename; no recurring repair runs. Older/extensionless writers do not maintain the catalog, so later missing coverage is reported. Source delivery does not install or migrate the operator's running app.
