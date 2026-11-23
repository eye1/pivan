---
task: T1856
pr: pending
category: Changed
release_note_required: true
---

- T1856 — An epic assistant or friction session that prepares a change now writes the content only. The task that receives it validates, fixes and delivers it, so the session no longer builds or runs tests, and it removes its scratch files once the handoff is stored.
  - Technical: rewrites `task/task-lifecycle.md` → Prepared change, bookkeeping delivery and the two prompts that point to it. The delivery task applies the patch as its starting point instead of applying it unchanged.
  - Risk/Migration: Takes effect with the next app update.
