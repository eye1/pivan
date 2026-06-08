# Release Notes

RepoHub GUI keeps operator-facing published release notes here. Feature branches add task-time entries as separate files under `release-notes/unreleased/`; release-cut work validates and promotes those fragments into this file so parallel tasks do not edit the same `Unreleased` block.

**Current app version:** 0.1.0
**Version source of truth:** `package.json` `version`, mirrored into `src-tauri/tauri.conf.json` and `src-tauri/Cargo.toml` and checked by `npm run version:check`.

## Unreleased

Use this section for changes that have already been promoted into the published changelog but have not shipped in a dated version yet. New feature/task branches should add fragments under `release-notes/unreleased/` instead of adding bullets here. When cutting a release, validate/copy pending fragments, move applicable bullets under `## x.y.z — YYYY-MM-DD`, update the app version metadata, delete consumed fragments, and leave empty category headings under `Unreleased`.

### Added

- T204 — Added a format-preserving Kanban one-session transition helper and prompt phase ladder so autonomous task runs can move cards through Coding, QA, Review/PR, and terminal gate substates without ad-hoc `kanban.md` edits.
  - Technical: adds `scripts/kanban_session_transition.py` phase presets plus scheduler prompt guidance; terminal-state verification remains read-only.
  - Risk/Migration: none.
- T201 — Added explicit RepoHub GUI versioning guardrails and release-note release-cut guidance so app/package/Tauri/Cargo versions stay aligned with versioned release notes.
  - Technical: `package.json` is the version source of truth, `npm run version:check` verifies mirrored Tauri/Cargo metadata, and the Rust About metadata reads the package version injected by `build.rs`.
  - Risk/Migration: release cuts now update package, Tauri, and Cargo versions together before moving `Unreleased` notes into a dated version heading.
- T199 — Added a `scripts/prepare_worktree.sh` bootstrap/preflight helper so task-scoped worktrees install missing local npm dependencies, check Rust readiness, and print the standard isolated dev-smoke sequence before validation.
  - Technical: default mode mutates only the current checkout's ignored `node_modules`; `--check` provides a non-mutating preflight for agents that need to detect missing setup.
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

- T203 — Documented the smoke evidence contract so GUI task records include a saved `tmp/screenshots/` artifact for visual changes, or an explicit skip/failure reason with bridge/DOM/operator evidence when screenshots are not useful or cannot be captured.
  - Technical: updates bridge/overview/README guidance and makes `smoke_pi_bridge.sh` default screenshots land in repo-local `tmp/screenshots/` with timestamped names.
  - Risk/Migration: none.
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

- T207 — Fixed Kanban cockpit/resume regressions so the header Cockpit button opens the cockpit in one click from the Kanban board and the Resume task run action sends a literal `resume` command to the restored Pi session.
  - Technical: treats Cockpit clicks from the Kanban overlay as explicit show/activate gestures and prefixes preserved-session resume input with `resume` plus dispatcher context.
  - Risk/Migration: none.
- T206 — Reverted the Pi RPC CLI edit/write activity rendering changes from T194/T205 to restore the pre-PR #49 lazy/collapsed behavior after the rich diff rendering continued to throttle the app.
  - Technical: removes automatic rich diff mounting for active/latest edit/write entries and restores the previous lightweight streaming card behavior.
  - Risk/Migration: operators lose the T194 edit-diff streaming polish, intentionally, in favor of responsiveness.
- T202 — Restored clickable Markdown links in Pi RPC assistant previews, including cockpit/latest-message surfaces with no selected task.
  - Technical: centralizes safe link target resolution for `http(s)`, `file://`, workspace-relative, hash-only, and unsupported protocols across Pi panel, cockpit previews, and AI message tabs.
  - Risk/Migration: none.
- T190 / PR #43 — Fixed Kanban-started cockpit status context so the cockpit header keeps showing the task the Pi session was started for instead of being retargeted by later heuristic activity from another task.
  - Technical: stores explicit Kanban Pi RPC session context at registration time and gives it precedence over fallback remembered task paths.
  - Risk/Migration: none.
- T188 / PR #40 — Restored the recent AI messages picker so thinking-only sessions stay hidden by default until the operator toggles thinking on.
  - Technical: preserves the cockpit latest-message thinking fallback while making the picker’s assistant-only filter authoritative again.
  - Risk/Migration: none.

## Version history

No versioned release has been cut from this repository-local changelog yet. The first release cut should move applicable `Unreleased` bullets under a dated `## 0.1.0 — YYYY-MM-DD` (or the chosen next version) heading.

## Entry format

Use the most specific heading that applies (`Added`, `Changed`, `Fixed`, `Removed`, `Security`, or `Internal`). Keep each bullet concise and operator-facing first:

```markdown
- T123 / PR #45 — Operator-facing summary.
  - Technical: implementation detail useful to maintainers, if relevant.
  - Risk/Migration: required operator action, compatibility concern, or rollback note, if relevant.
```

## When a task needs an entry

Add a release-note fragment for changes that affect operators, users, install/build behavior, app workflow, task lifecycle behavior, persistence, integration contracts, public docs, or repo operation. Use `release-notes/unreleased/TNNN-short-slug.md`; release-cut work promotes reviewed fragments into this file.

A task can record “no release note needed” in its checklist/trace instead of editing this file when the change is only tests, refactoring with no behavior change, chores with no repo-operation impact, or an abandoned/experimental change that does not ship.

Multi-repo tasks update each affected repo’s release notes independently. If only one repo has a shippable/operator-facing change, only that repo needs an entry.
