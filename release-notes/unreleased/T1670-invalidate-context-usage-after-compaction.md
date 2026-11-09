---
task: T1670
pr: pending
category: Fixed
release_note_required: true
---

- T1670 — Context usage now shows as unknown after successful compaction until fresh usage arrives, rather than keeping the old fill. Ordinary unavailable reads still retain the last known reading, and model capacity stays unchanged.
