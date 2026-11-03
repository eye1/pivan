---
task: T1543
pr: pending
category: Fixed
release_note_required: true
---

- T1543 — Storage estimates now show physical canonical disposable-folder allocation regardless of recovery holds or registration, with remaining scratch labeled Other scratches.
  - Technical: Shared blocks count once, preferring earlier non-scratch categories, then Disposable over Other. Legacy incompatible scratch samples remain unknown until refreshed.
  - Risk/Migration: Display only; cleanup eligibility, holds and retention windows are unchanged. Source delivery does not install this behavior or reclaim space.
