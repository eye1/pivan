---
task: T529
pr: pending
category: Changed
release_note_required: true
---
- T529 — Moved Pi session startup prompt builders into the dedicated prompt-template area and softened epic assistant sessions toward analysis, opinions, planning, and lightweight operational help by default.
  - Technical: the epic assistant, harness sync repair, and local harness Check repair prompts now live under `src/promptTemplates/`, while durable code/docs/config work remains gated by normal Pivan task/worktree/PR/validation policy.
  - Risk/Migration: none.
