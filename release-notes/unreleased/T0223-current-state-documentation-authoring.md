---
task: T0223
pr: pending
category: Changed
release_note_required: true
---

- T0223 — When a task changes a documented rule, sessions are now told to rewrite the passage that states it, so the document reads as the rule in force now. This applies to repository documentation and epic `repos.md` catalogs as well as skills. Sessions should no longer append task-labelled paragraphs such as "T0123 extends the above". History stays in the trace, the PR or a changelog, and an exception links the decision it rests on.
  - Technical: guidance only. New "Changing a documented rule" section in the bundled `rh-task/SKILL.md`, one link to it from `task-lifecycle.md`, a short route note in `docs/bundled-harness-skills.md` and one structural test. No checker, gate or required read is added.
  - Risk/Migration: existing documents are not rewritten. Sessions get the guidance after a later compatible app build; merging the source does not update installed resources or running sessions.
