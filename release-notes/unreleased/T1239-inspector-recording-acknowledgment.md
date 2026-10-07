---
task: T1239
pr: pending
category: Fixed
release_note_required: true
---

- T1239 — Make Safari capture recording-state checks consistent when Accessibility supplies the Start/Stop label through Title rather than Description.
  - Technical: Use the same exact semantic labels for selection and enabled-state acknowledgment; refuse ambiguous/conflicting recording controls and retain the uncertain-stop no-retry guard.
  - Risk/Migration: No version, permission, target, timeout or resource-bound changes. This is a capture-tool correction, not a memory-growth or background-reset fix; large native captures can still stall or exhaust resources.
