---
task: T1711
pr: pending
category: Fixed
release_note_required: true
---

- T1711 — Resume recovers missing session metadata automatically, including sessions created by an older running app. Existing complete records remain cheap to browse and search, without rereading conversations on append.
  - Technical: Per-session atomic repair replaces the runtime bulk-import/completion marker; genuine invalid history or storage failures remain visible. Existing names are not periodically refreshed after failed live writes.
