---
task: T0216
pr: pending
category: Changed
release_note_required: true
---

- T0216 — Guided task creation now asks planners to avoid non-trivial redundancy across task packets: each fact has one owner (plan, technical spec, checklist or trace), and standing delivery/validation/CI policy is cited by its authoritative section instead of being copied into every ticket. Task-specific stronger obligations are still written once with their source.
  - Technical: Shared guided-create artifact/spec contracts, the bundled `guided-create-task.md` scaffold and `rh-task/task-lifecycle.md` (new Nonredundant packet authoring section) were aligned; the compiled prompt now also carries the precommit attempt recovery wording the direct renderer already had.
  - Risk/Migration: none; existing task packets are not rewritten and no new validator or size limit is added.
