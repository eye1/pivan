---
task: T1855
pr: pending
category: Changed
release_note_required: true
---

- T1855 — Planning writes smaller task packets: a small or documentation-only change gets a plan and a checklist, and a technical spec is written only when the change needs a technical contract. A new built-in `documentation` skill states where each kind of document belongs, a suggested size for it and how a changed rule is written down.
  - Technical: adds the bundled `documentation` skill (eleven built-ins). `task` and `task-lifecycle.md` route to it in place of their own authoring rules; guided Create, the workspace `AGENTS.md` template and the improve-documentation task type point to it. Cached skill generations created before this skill stay recognized.
  - Risk/Migration: `documentation` is now a reserved built-in skill name; a workspace skill with that name loses to the built-in. Takes effect with the next app update; existing task packets are not rewritten.
