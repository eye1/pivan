---
task: T2485
category: Added
release_note_required: true
---

- T2485 — With **Duty** on, failed CI on a protected branch is picked up for you: one repair task is started, or Remote CI says why none is needed.
  - Duty alerts you instead of starting another repair when an earlier fix did not hold. If it cannot check what a failed run needs, **Start now** shows the error and the next check retries.
  - Risk/Migration: needs matching app and runtime versions.
