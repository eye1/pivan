---
task: T654
pr: pending
category: Fixed
release_note_required: true
---
- T654 — Fixed Pivan-generated epic task indexes so root-layout task tables remove the stale `Checklist` column, and checklist validation now catches visible `vN/plan` or `vN/trace` root navigation labels.
  - Technical: Keeps legacy five-column INDEX tables repairable while emitting the four-column `#`, `Slug`, `Progress`, `Status` contract.
  - Risk/Migration: Existing maintained workspaces should run the updated generated-state repair before expecting clean local harness checks.
