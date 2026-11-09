---
task: T1675
pr: pending
category: Changed
release_note_required: true
---

- T1675 — Protected CI monitoring reuses unchanged verified historical failure details, including recovered failures, instead of repeatedly downloading them.
  - Fresh discovery, ancestry checks and independent Repair, delivery and merge verification remain unchanged. Missing, changed or expired proof still requires fresh details.
