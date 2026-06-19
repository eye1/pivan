---
task: T318
pr: pending
category: Fixed
release_note_required: true
---
- T318 — Made CI monitoring use RepoHub's shared executable resolver so installed-app launches can find GitHub CLI outside the inherited app PATH, and replaced raw `gh` spawn failures with install/auth guidance.
  - Technical: CI monitor `gh pr view` and `gh run list` calls now use the shared resolver plus augmented PATH/non-interactive child environment; setup warnings also identify off-PATH `gh` installs.
  - Risk/Migration: GitHub CLI remains optional for first setup, but live PR/CI monitoring still requires `gh auth login`.
