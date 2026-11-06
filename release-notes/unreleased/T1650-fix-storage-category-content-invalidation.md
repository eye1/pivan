---
task: T1650
pr: pending
category: Fixed
release_note_required: true
---

- T1650 — Storage estimates for Main repos, Worktrees, Task files and Artifacts now refresh when covered contents disappear inside surviving directories, without rescanning unchanged peers or adding cleanup controls.
  - Technical: Bounded shallow metadata observations and admitted deletion-owner notifications, including epic/artifact container operations, preserve partial-failure, in-flight and restart invalidation. Arbitrary deeper external edits retain periodic refresh.
  - Risk/Migration: Delete can now refuse before content effects when bounded storage notification is busy, unsafe, protected or over its resource limits. Derived storage cache v3 cold-rebuilds older data without migration and preserves the newest prior-format namespace through failed replacement; compatible app/helper adoption is required for the owner notification protocol. No live cleanup or installed-app change is performed.
