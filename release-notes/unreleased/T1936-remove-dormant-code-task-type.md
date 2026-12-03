---
task: T1936
category: Added
release_note_required: true
---

- T1936 — Create task offers a built-in **Remove dormant code** type. Its brief runs the repository's dead-code gates, looks for larger unused features, tools and CI jobs, proves they are unused from current consumers and usage history, asks you for the removal scope and then forms one revertible removal ticket. Choosing it deletes nothing and does not start implementation.
  - Technical: new guided-create category `remove-dormant-code`, accepted by native creation and `pivan-harness task-create-session`; no new request fields.
  - Risk/Migration: none.
