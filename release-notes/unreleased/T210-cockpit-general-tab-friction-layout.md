---
task: T210
pr: pending
category: Changed
release_note_required: true
---
- T210 — Refined the Cockpit General tab into a true four-quadrant session overview, with failed tool calls using the same expandable card behavior as normal tool calls.
  - Technical: Failed tool summaries now retain enough input metadata for expandable details, and the General tab layout uses an explicit 2×2 grid: latest AI and failed tools on the left, skills/commands and tool calls on the right.
  - Risk/Migration: none.
