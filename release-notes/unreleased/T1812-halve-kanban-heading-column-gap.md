---
task: T1812
pr: pending
category: Fixed
release_note_required: true
---

- T1812 — The Kanban board sits closer to its heading, halving the blank strip between the "Kanban board" header and the column tops.
  - Technical: `.kanban-board-pane` top padding reduced from 8px to 2px in `src/styles/100-kanban.css`; shared panel body padding (4px) and header are unchanged, so the composed gap drops from 12px to 6px. Regression assertion updated in `KanbanBoardPane.test.tsx`.
  - Risk/Migration: none.
