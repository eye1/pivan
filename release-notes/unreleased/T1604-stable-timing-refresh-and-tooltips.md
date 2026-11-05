---
task: T1604
pr: pending
category: Fixed
release_note_required: true
---

- T1604 — Keep timing tooltips readable with a ten-second routine refresh cooldown, while refreshing promptly at call, tool and session boundaries. Compare discrepancy warnings at a shared activity cutoff so sparse live activity does not create false drift.
  - Technical: Timing collection, activity Total, Unknown and genuine-overrun thresholds are unchanged.
  - Risk/Migration: none.
