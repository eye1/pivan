---
task: T1743
pr: pending
category: Changed
release_note_required: true
---

- T1743 — `pivan-harness help <command>` now shows that command's help, and a mistyped command prints a short "did you mean" suggestion instead of repeating the whole catalog.
  - Technical: `help doctor|run|version|help|app` print short usage without a workspace; other names delegate to `<command> --help` with unchanged admission. Unknown commands still exit 1. Catalog column alignment and the CLI doc's operational file manifest (now all 39 commands) were corrected.
  - Risk/Migration: scripts that parsed the full catalog from unknown-command stderr will now see a three-line message.
- T1743 — Checklist and Kanban schemas now ship with the built-in `rh-task` skill, so agents read them directly as normal file reads; `pivan-harness docs` is retired and points there instead.
  - Technical: `checklist-schema.md`, `kanban-json-schema.md` and `kanban.schema.json` moved from `tools/pivan-harness/references/` into `src-tauri/harness-skills/.agents/skills/rh-task/` (bundled-skill assets) and are listed in rh-task Helper refs. `docs` exits 1 with the new location and no effects. The checklist schema now documents creation-state, tech-spec and closure metadata and no longer describes retired Proposed stub publication; the Kanban guide lists every root field and its operational history moved to `docs/kanban-workflows.md`. `workspace-hygiene.md` is removed (it advised removals that the scheduler now owns); use `worktree-audit --help` / `dev-process-audit --help`.
  - Risk/Migration: older installed harnesses keep serving their packaged copies until a compatible installer is adopted. Scripts calling `pivan-harness docs` must read the bundled skill files instead. Workspace copies are untouched.
- T1743 — `pivan-harness doctor` now prints a short readable summary and a `Problems:` list with suggested fixes, and exits 1 when something needs attention.
  - Technical: problems are missing runtime/task-identity protocol, unsupported Python, no valid workspace, unavailable git/gh, or degraded/unavailable git operation records (a not-yet-created store is fine). `doctor --json` output is unchanged but shares the new exit status; `doctor --help` works.
  - Risk/Migration: scripts that ran `doctor` and expected exit 0 whenever the runtime existed will now see exit 1 on reported problems.
- T1743 — `pivan-harness` always works in the one workspace your Pivan session uses (or the one selected in the app), no matter which directory you run it from; every `<command> --help` now works anywhere.
  - Technical: resolution is `PIVAN_WORKSPACE_ROOT`, else the app's saved `workspace.json` selection; the current-directory search is removed and an invalid configured source is refused instead of skipped. `bootstrap`, `calc-proposal-cost`, `script-tests`, `task-ci-wait` and `task-create-session` run without a workspace; help skips workspace, identity validation and admission. `checklist`, `lock`, `script-tests` and `scan-open-kanban` gained real `--help`. `--workspace` remains only as an undocumented override.
  - Risk/Migration: terminal use outside a Pivan session now uses the app's selected workspace rather than the directory you are in; with no selection, commands needing a workspace refuse with a clear message (`bootstrap` still checks the current clone for first-time setup).
- T1743 — `pivan-harness git-record` prints readable indented JSON in a terminal (or with `--pretty`), and its help explains where operation IDs come from.
  - Technical: piped output stays one compact JSON line; other arguments are refused with a pointer to `help git-record`.
  - Risk/Migration: none for scripts that pipe the output.
- T1743 — `pivan-harness git-index-lock --help` now explains its purpose and the inspect → recover steps up front, and its JSON is readable in a terminal.
  - Technical: piped output stays one compact line; no behavior or safety-check change.
  - Risk/Migration: none.
- T1743 — Pivan sessions now fix a stale Git `index.lock` themselves through the safe `git-index-lock` inspect → recover flow instead of stopping or deleting it by hand.
  - Technical: bundled rh-task guidance and the harness-sync-repair prompt allow `recover` only when `inspect` reports `eligible: true` (no holder or running Git), followed by one retry of the failed Git command; otherwise stop and report. No tool behavior change.
  - Risk/Migration: the tool's documented residual race with unmanaged Git writers still applies.
- T1743 — Every `pivan-harness <command> --help` now shows the real command name instead of an internal script file, and `workspace-publish --help` explains what it does, with examples, result states and exit codes.
  - Technical: argparse helpers set `prog="pivan-harness <command>"`; `lock` and `sync-progress` help reworded; `workspace-publish` moved to the "Task state and validation" catalog group and prints indented JSON on a terminal.
  - Risk/Migration: none; arguments, output fields and exit codes are unchanged.
- T1743 — `pivan-harness run <runtime-path>` is retired; use the named commands. The finished checklist-progress migration tool and its runbook are removed.
  - Technical: `run` refuses without executing anything (exit 1) and is no longer listed or suggested. `rh-migrate-checklist-progress.py`, its tests and `docs/checklist-progress-migration.md` are deleted (T1037 migration already applied). Some low-value help-wording tests were removed; behavior tests remain.
  - Risk/Migration: scripts calling `run agent/...` must switch to the named command.
- T1743 — `pivan-harness reserve-task-id` is retired; use `create-task-stub`, which reserves the ID and publishes a valid task in one step.
  - Technical: the command refuses without reserving anything; the reservation script remains internal to `create-task-stub`.
  - Risk/Migration: scripts that reserved IDs directly must use `create-task-stub`.
- T1743 — `create-task-stub --help` now explains `--allow-pending` and lists its exit codes; the inert `--status` option is removed.
  - Technical: stubs are always Not started; `--status` (any value) is now an unknown-argument error with no effects, as `--status proposed` already was.
  - Risk/Migration: callers passing `--status not-started` must drop it (no in-repo caller does).
- T1743 — `pivan-harness lock` drops the ignored `--session-id`/`--session-label` options and unused internal helpers; locking behavior is unchanged.
  - Technical: those options never reached the lock file (which records only owner and start time); they are now usage errors (exit 2). Dead-code baseline entries removed.
  - Risk/Migration: callers passing those options must drop them (no in-repo caller does).
- T1743 — `pivan-harness task-ready` is retired; creators use `task-start`, which performs the same handoff.
  - Technical: the command refuses without effects; the readiness logic stays internal to `task-start` and the app's `task.ready-verify` operation. The dispatcher prompt now only warns against re-running creator `task-start`.
  - Risk/Migration: scripts using `task-ready --verify-only` should use the app operation or the internal script.
- T1743 — `pivan-harness task-start --help` now explains its three modes (creator handoff, operator-named background start, chain approve/revoke) with examples and exit codes.
  - Technical: help text only; behavior unchanged.
  - Risk/Migration: none.
