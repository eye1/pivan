---
task: T1239
pr: pending
category: Fixed
release_note_required: true
---

- T1239 — Make Safari capture recording-state checks consistent when Accessibility supplies the Start/Stop label through Title rather than Description.
  - Technical: Use the same exact semantic labels for selection and enabled-state acknowledgment; refuse ambiguous/conflicting recording controls and retain the uncertain-stop no-retry guard.
- T1239 — Add an explicitly selected Memory-only Safari capture mode to compare sampled JavaScript, image, layer, page and other memory categories without requesting heap snapshots.
  - Technical: One bounded recording/export, separate strict artifact validation and numeric summaries, existing opt-in/cohort/resource/cleanup guards; default heap capture unchanged.
  - Risk/Migration: No Safari/macOS version, permission, target, timeout or resource-bound changes. This is a capture-tool correction, not a memory-growth or background-reset fix; large native captures can still stall or exhaust resources.
- T1239 — Let automated capture run with About closed: read native inspection status and disable it during owned cleanup without scanning the Pivan UI.
  - Technical: Two identity-bound native bridge commands provide status and disable-only revocation; explicit UI opt-in remains required and no bridge command can enable inspection.
  - Risk/Migration: Requires a matching updated app and CLI. Older apps refuse explicitly instead of falling back to button scraping. Failed or unacknowledged cleanup remains visible; no installation/restart or new live capture is automatic.
