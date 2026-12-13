---
task: T2156
category: Fixed
release_note_required: true
---

- T2156 — Parallel dev-smoke tests use separate port ranges. If a port is still listening after shutdown, the failure names its role and identifies the process when the OS permits. The launcher leaves foreign processes alone.
