---
task: T218
pr: pending
category: Changed
release_note_required: true
---
- T218 — Documented separate onboarding profiles for normal operators versus RepoHub GUI contributors.
  - Technical: Normal operators can use a prebuilt installed app with `km-repo-tasks` and do not need the GUI source clone, Rust/Cargo, Tauri, or GUI `npm ci`; source-build instructions remain available for GUI maintainers.
  - Risk/Migration: Existing checkouts keep working; new machines should choose the lightweight operator path unless they need to modify or rebuild RepoHub GUI.
