# Release Notes

RepoHub GUI keeps operator-facing published release notes here. Feature branches add task-time entries as separate files under `release-notes/unreleased/`; release-cut work validates and promotes those fragments into this file so parallel tasks do not edit the same `Unreleased` block.

**Current app version:** 0.1.1
**Version source of truth:** `package.json` `version`, mirrored into `src-tauri/tauri.conf.json` and `src-tauri/Cargo.toml` and checked by `npm run version:check`.

## Unreleased

Use this section for changes that have already been promoted into the published changelog but have not shipped in a dated version yet. New feature/task branches should add fragments under `release-notes/unreleased/` instead of adding bullets here. When cutting a release, validate/copy pending fragments, move applicable bullets under `## x.y.z — YYYY-MM-DD`, update the app version metadata, delete consumed fragments, and leave empty category headings under `Unreleased`.

### Added

### Changed

### Fixed

### Removed

### Security

### Internal

## 0.1.1 — 2026-06-15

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
- T221 — Added a guided Create task entry point that captures a rough idea, selects an existing or new-epic target, and launches a dedicated Pi clarification session before any task ticket is created.
  - Technical: adds a prompt builder/session thunk plus focused modal UI and tests; the prompt reads canonical RepoHub task docs, performs duplicate checks, prefers the questionnaire add-on when available, and falls back to RPC-supported input/select/confirm questions.
  - Risk/Migration: none.

### Changed

- T223 — Formalized the RepoHub GUI release-cut procedure and cut version `0.1.1` with synchronized app/package/Tauri/Cargo metadata and versioned release notes.
  - Technical: release cuts now follow a documented operator-gated runbook for fragment review, version updates, release-note promotion, validation, build/smoke evidence, PR/CI, merge, and publish/tag/distribution handoff.
  - Risk/Migration: git tags, GitHub releases, notarization, distribution, and announcements remain explicit operator approval gates.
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
- T208 / PR #62 — Changed release-note capture so feature branches add per-task fragments under `release-notes/unreleased/` instead of editing the shared `RELEASE_NOTES.md` `Unreleased` block.
  - Technical: adds fragment format/validation guidance plus `scripts/collect_release_note_fragments.py` for release-cut preview and checks.
  - Risk/Migration: release-cut tasks now validate/copy/delete consumed fragments when promoting notes into a dated release section.
- T209 — Dev builds no longer run native Pi/harness git sync by default, preventing local dev app instances from auto-committing harness/control changes normally handled by production.
  - Technical: set `VITE_REPOHUB_DEV_NATIVE_GIT_SYNC=1` when intentionally testing native Pi lifecycle git sync in dev; production builds remain enabled by default.
  - Risk/Migration: manual git status/diff and manual commit/push actions are unchanged.
- T210 — Refined the Cockpit General tab into a true four-quadrant session overview, with failed tool calls using the same expandable card behavior as normal tool calls.
  - Technical: Failed tool summaries now retain enough input metadata for expandable details, and the General tab layout uses an explicit 2×2 grid: latest AI and failed tools on the left, skills/commands and tool calls on the right.
  - Risk/Migration: none.
- T211 — Moved the About button to the end of the editor toolbar so it sits next to the memory indicator.
  - Technical: preserves the existing About dialog behavior while changing only the toolbar action order.
  - Risk/Migration: none.
- T212 — Updated Kanban cards to show each task's epic number and removed the unreliable PR-ready card badge from the board.
  - Technical: derives the card tag from each card's epic metadata and keeps PR state available in detail/metadata surfaces without showing a card-level PR-ready signal.
  - Risk/Migration: none.
- T214 / PR #71 — Added production app identity diagnostics that distinguish stable signed app identity from target-bundle/raw-binary fallback when investigating Screen Recording/TCC failures.
- T216 — Improved the Kanban task detail rail so the header and Close button stay reachable while the detail content scrolls, with Task files moved near the top for faster checklist/plan/trace access.
  - Technical: Detail content now scrolls inside a dedicated container below the fixed rail header.
  - Risk/Migration: none.
- T218 — Documented separate onboarding profiles for normal operators versus RepoHub GUI contributors.
  - Technical: Normal operators can use a prebuilt installed app with `km-repo-tasks` and do not need the GUI source clone, Rust/Cargo, Tauri, or GUI `npm ci`; source-build instructions remain available for GUI maintainers.
  - Risk/Migration: Existing checkouts keep working; new machines should choose the lightweight operator path unless they need to modify or rebuild RepoHub GUI.
- T220 — Simplified the Kanban task-start prompt so one-session runs rely on canonical RepoHub harness behavior, while keeping Kanban-specific task/run metadata, PR backlinking, transition-helper guidance, and terminal-verifier routing.
  - Technical: Removes duplicated inline E0007-only workflow wording and points terminalization through the workspace Kanban terminal verifier.
  - Risk/Migration: none.
- T222 — Simplified the Create task intake dialog and added a Pi session questionnaire widget so structured clarification questions can be answered in the GUI when the questionnaire tool appears in Pi RPC activity.
  - Technical: removes the redundant start-confirmation checkbox and visible pre-session contract block, closes the modal after successful Pi session start, parses questionnaire-style payloads, renders RepoHub-owned questionnaire protocol messages without calling the native Pi questionnaire tool, lets questionnaire entries open in a larger answer dialog, sends collected answers back to Pi as a normal message, keeps fallback UI focused on the questions instead of showing native tool errors, and trims guided prompt context so it references workspace counts/selected epic files instead of embedding the full epic/task list.
  - Risk/Migration: none.
- T224 — Added an About dialog Shortcuts section for app-level shortcuts and removed the redundant Recent files / Recent AI messages shortcut-only toolbar buttons while keeping the keyboard shortcuts available.
  - Risk/Migration: none.
- T225 — Removed the Plan and Analysis columns from the Kanban board so created tickets enter Intake until activated, then move directly into Coding or later delivery lanes.
  - Technical: maps legacy `kanban.md` Plan/Analysis lane metadata into supported lanes and updates transition/scheduler/autonomy copy and tests.
  - Risk/Migration: existing task metadata is preserved; legacy Plan/Analysis cards are shown in Intake for not-started tasks or Coding for active tasks.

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
- T213 — Fixed raw GitHub PR URLs in Pi RPC assistant output so completion summaries such as `PR merged: https://github.com/.../pull/64` render as clickable safe-link controls.
  - Technical: extends the Pi activity markdown renderer to autolink raw `http(s)` URLs while preserving Markdown links, code-block safety, and the existing safe opener path.
  - Risk/Migration: none.
- T217 — Added a single production app-owned screenshot helper for smoke tests so stable RepoHub GUI captures dev-build windows without requiring Screen Recording permission for each generated dev app identity.

### Removed

- T215 — Removed the Kanban detail rail’s guardrail-entry section, empty state, and “Add guardrail result” dialog so the board no longer exposes premature manual guardrail capture UI.
  - Technical: keeps parsed guardrail metadata available for card overlays, autonomy gates, and scheduler decisions while deleting the unused capture modal/wiring.
  - Risk/Migration: none.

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
