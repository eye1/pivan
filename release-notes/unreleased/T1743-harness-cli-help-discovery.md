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
