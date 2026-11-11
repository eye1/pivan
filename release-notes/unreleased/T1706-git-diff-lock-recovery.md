---
task: T1706
pr: pending
category: Fixed
release_note_required: true
---

- T1706 — Read-only native diffs avoid unnecessary index refresh locks, and Git diagnostics distinguish incomplete observations from current activity while retaining legitimate helper attribution.
  - Technical: Separate `git-index-lock inspect` and explicitly confirmed `recover` commands provide exact-target macOS stale-lock recovery with fresh process/holder and physical-identity checks. Background sync never deletes locks.
  - Risk/Migration: Recovery refuses live, changed, unsafe or uninspectable targets. Unmanaged writers can still race the final check/unlink interval; confirmation discloses that limit. Source delivery does not update an installed app or CLI.
