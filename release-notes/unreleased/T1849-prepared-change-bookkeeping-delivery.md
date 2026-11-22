---
task: T1849
pr: pending
category: Changed
release_note_required: true
---

- T1849 — An epic assistant or a Cockpit friction session that has already worked out a change can offer to finish it and hand it to a delivery-only task. It prepares the change only after you confirm, outside any repository checkout; the task then applies it unchanged and delivers it through the normal pull request and CI.
  - Technical: guidance only. The procedure is in the bundled `task` skill (`task-lifecycle.md` → Prepared change, bookkeeping delivery); the ticket-boundary rules, the two session prompts and `docs/task-create-session.md` point to it. No new command, field or schema.
  - Risk/Migration: takes effect with the next app update; running sessions keep their current guidance.
