---
task: T1441
pr: pending
category: Changed
release_note_required: true
---

- T1441 — Open a newer Pivan while the older app and its Pi sessions remain usable; production startup no longer refuses another instance.
  - Technical: Cooperating app/helper versions coordinate conflicting workspace mutations with short OS advisory transactions and shared background-attempt cadence, without serializing independent reads or granting new task/merge/cleanup authority.
  - Risk/Migration: Already-running versions without this protocol and arbitrary external tools cannot participate retroactively. Avoid simultaneous conflicting operations during the first mixed-version upgrade; neither app is automatically quit, restarted, migrated or restricted. Source delivery does not install or release this behavior.
