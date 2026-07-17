---
task: T636
pr: pending
category: Changed
release_note_required: true
---
- T636 — Guided Create now asks planners to produce a concise `tech-spec.md` execution packet for repo-changing implementation tasks, while fresh workspace scaffold guidance teaches coders to use checklist plus tech spec as the primary implementation context.
  - Technical: Non-applicable docs/research/mechanical tasks record an explicit no-spec reason, and packaged `rh-task` guidance now permits bounded evidence-based technical deviations without changing scope, acceptance, policy, or safety gates.
  - Risk/Migration: Existing tasks without a technical spec continue to use the prior checklist/plan/trace activation path.
