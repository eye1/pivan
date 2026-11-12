---
task: T1736
pr: pending
category: Changed
release_note_required: true
---

- T1736 — Joint operator review of bundled guidance: shorter, plain-language workspace `AGENTS.md` template and clearer `bash-cli` skill.
  - Technical: scaffold `AGENTS.md` keeps workspace-level rules and points to the owning skill for the rest; removes restated delivery/CI contract, the `Blocked by:` format (owned by the checklist schema), CLI flag details (owned by `--help`), the bash 3.2 contributor rule (enforced by CI) and the stale memory/slash-command references; new workspaces no longer get the obsolete empty `audits/`, `reports/` and `repos/` folders; adds the tool-boundary rule for when to ask the operator to turn the guard off. `bash-cli` adds pipe exit-status, per-call working directory and `${var:?}` guidance, fixes a here-doc example that contradicted its own read-tool rule, defers the search-root list to AGENTS and aligns retry wording with the task-state friction rules. `clean-code` is shorter and defers rollout/resilience to delivery-engineering and speculative-design warnings to pragmatic-engineering; it no longer suggests quarantining flaky tests. `delivery-engineering` states the early-smoke/stable-head validation sequence once as plain numbered steps and edge rules, and points to rh-task for approval, failure-handling and merge gates instead of restating them. `pragmatic-engineering` has compact sources and a concrete intent example. `rh-epic` fixes the manual INDEX header (no `Versions` column), drops the obsolete manual-creation fallback and `proposed` counts, turns epic formation into a short checklist and prefers `scan-open-kanban` for status. Tests that only pinned AGENTS or delivery-engineering wording were removed. Further skill changes from the same review may follow in this PR.
  - Risk/Migration: guidance-only. Existing workspaces keep their current `AGENTS.md` until it is aligned to the scaffold.
