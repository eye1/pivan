---
task: T312
pr: pending
category: Added
release_note_required: true
---
- T312 — Added automatic Kanban PR CI monitoring so failing checks on tracked task branches are surfaced in the board/detail UI while RepoHub is open.
  - Technical: polls recorded task PRs through the backend GitHub CLI path and stores transient normalized CI state in Redux without writing routine poll results back to task files.
  - Risk/Migration: requires authenticated GitHub CLI access for live CI status; unauthenticated/offline states show as monitor unavailable.
