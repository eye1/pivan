# Release Notes

RepoHub GUI keeps operator-facing release notes here. Add entries while doing the source change, not after the task is otherwise complete.

## Unreleased

### Added

- T204 — Added a format-preserving Kanban one-session transition helper and prompt phase ladder so autonomous task runs can move cards through Coding, QA, Review/PR, and terminal gate substates without ad-hoc `kanban.md` edits.
  - Technical: adds `scripts/kanban_session_transition.py` phase presets plus scheduler prompt guidance; terminal-state verification remains read-only.
  - Risk/Migration: none.
- T196 — Added a richer About dialog with version/build, workspace/runtime diagnostics, support links, and a copyable diagnostic summary.
  - Technical: replaces the native macOS About menu item with an in-app dialog backed by a low-risk Tauri metadata command and service-wrapped menu event.
  - Risk/Migration: none.
- T191 — Added a bounded `scripts/dev_bridge.sh wait-health` helper and smoke guidance so isolated dev-app smoke scripts wait for the bridge port printed by `launch-dev.sh` before issuing UI commands.
  - Technical: `wait-health` requires both `/health` and a safe `get-state` command roundtrip; `smoke_pi_bridge.sh` now uses it and docs standardize per-instance `REPOHUB_DEV_*` port examples.
  - Risk/Migration: none.
- T189 / PR #41 — Linked E0007 policy/orientation docs to the repo-local release-note workflow so future repo-changing tasks check `RELEASE_NOTES.md` before close.
- T185 — Added this release-note process pilot so RepoHub GUI changes have a standard close-time place to record operator-facing changes, technical notes, and migration/risk notes when needed.

### Changed

- T200 — Documented canonical Vitest commands for full, focused, coverage, watch, and serial-debug runs so agents avoid Jest-only flags during validation.
  - Technical: adds a docs guard test that allows explicit warnings but fails runnable docs/scripts if unsupported Jest flags are reintroduced.
  - Risk/Migration: none.
- T197 — Added structured task ↔ PR linkage for Kanban runs so task details expose PR URL/number/state/CI/task backlink and one-session PR prompts include a RepoHub task backlink section.
  - Technical: `kanban.md` now supports `PR number`, `PR URL`, `PR state`, `PR CI`, and `PR task link` fields with checklist PR fallback parsing for older tasks.
  - Risk/Migration: existing free-form `PR` metadata remains supported.
- T186 — Added production app identity diagnostics and narrowed Screen Recording guidance so agents verify stable path/signature/fallback state before asking operators to re-enable an already-allowed RepoHub GUI app.
  - Technical: `scripts/prod_app_identity.sh` reports bundle id, TeamIdentifier, signing summary, and running process paths; install/launch/smoke helpers now print diagnostics and distinguish terminal-owned screenshot failures from production Pi RPC screenshot failures.
  - Risk/Migration: none.
- T193 / PR #46 — Reduced low-signal Kanban autonomy-policy noise in task details and Kanban-started Pi prompts while keeping explicit safety gates visible.
  - Technical: detail rail now emphasizes compact safety gates and task-specific policy exceptions; prompt construction no longer copies the full allowed/forbidden/stop-condition lists verbatim.
  - Risk/Migration: none.

### Fixed

- T205 — Fixed Pi RPC CLI edit streaming performance by rendering active streaming edits as plain text instead of rebuilding rich diff tables on every streamed argument chunk.
  - Technical: completed edit/result entries still use the static cockpit-style diff renderer; only in-flight edit tool calls use the cheap plain-text preview.
  - Risk/Migration: none.
- T194 — Improved Pi RPC edit/write tool-call rendering so the active edit stays expanded, earlier edits collapse only when a newer edit starts, and completed edits show cockpit-style diff context.
  - Technical: reuses the shared static diff row rendering with hunk/full-diff context while preserving lazy mounting and preview limits for historical/large activity.
  - Risk/Migration: none.
- T190 / PR #43 — Fixed Kanban-started cockpit status context so the cockpit header keeps showing the task the Pi session was started for instead of being retargeted by later heuristic activity from another task.
  - Technical: stores explicit Kanban Pi RPC session context at registration time and gives it precedence over fallback remembered task paths.
  - Risk/Migration: none.
- T188 / PR #40 — Restored the recent AI messages picker so thinking-only sessions stay hidden by default until the operator toggles thinking on.
  - Technical: preserves the cockpit latest-message thinking fallback while making the picker’s assistant-only filter authoritative again.
  - Risk/Migration: none.

## Entry format

Use the most specific heading that applies (`Added`, `Changed`, `Fixed`, `Removed`, `Security`, or `Internal`). Keep each bullet concise and operator-facing first:

```markdown
- T123 / PR #45 — Operator-facing summary.
  - Technical: implementation detail useful to maintainers, if relevant.
  - Risk/Migration: required operator action, compatibility concern, or rollback note, if relevant.
```

## When a task needs an entry

Add a release-note entry for changes that affect operators, users, install/build behavior, app workflow, task lifecycle behavior, persistence, integration contracts, public docs, or repo operation.

A task can record “no release note needed” in its checklist/trace instead of editing this file when the change is only tests, refactoring with no behavior change, chores with no repo-operation impact, or an abandoned/experimental change that does not ship.

Multi-repo tasks update each affected repo’s release notes independently. If only one repo has a shippable/operator-facing change, only that repo needs an entry.
