# Workspace Hygiene — Cleanup Audits

Operator-facing reference for the two periodic-cleanup audit scripts: the **worktree cleanup audit** (`pivan-harness worktree-audit`) and the **dev-process cleanup audit** (`pivan-harness dev-process-audit`). Run these when cleaning up after repo-changing or smoke/dev-app tasks, or as a periodic workspace hygiene check. Both are also wired into the `rh-task` close guidance (see `.agents/skills/rh-task/task-lifecycle.md`).

---

## Worktree cleanup audit

Canonical primary clones live under `${PIVAN_REPOSITORIES_ROOT:-$HOME/Library/Application Support/com.pivan.app/repositories}/<repo>`, while task-scoped source worktrees live under the separate app-owned root (`~/Library/Application Support/com.pivan.app/worktrees/<repo>/<task-or-branch>` by default). Use the audit before/after closing repo-changing tasks or as a periodic workspace hygiene check. A legacy `<workspace>/repos/_worktrees` root is scanned only when it still exists during migration.

```bash
# Create/resolve a canonical task worktree
pivan-harness task-worktree --repo <repo-name> --branch <feature-branch>

# Read-only report across canonical and any residual legacy root
pivan-harness worktree-audit

# Read-only legacy migration plan
pivan-harness worktree-audit --migration-plan

# Show cleanup commands for the safe bucket
pivan-harness worktree-audit --commands

# Remove only worktrees classified as safe
pivan-harness worktree-audit --apply --safe-only
```

Bucket meanings:

| Bucket                                          | Meaning                                                                     | Action                                                                                   |
| ----------------------------------------------- | --------------------------------------------------------------------------- | ---------------------------------------------------------------------------------------- |
| `✅ SAFE TO REMOVE`                             | Clean worktree with merged/closed PR or terminal-task proof                 | OK to remove with `--apply --safe-only` or the emitted commands                          |
| `🔒 KEEP — ACTIVE TASK` / `🟡 KEEP — ACTIVE PR` | Current task or open PR still owns it                                       | Do not remove                                                                            |
| `⚠️ REVIEW — ...` / `❓ REVIEW — ...`           | Dirty/untracked files, running process, stale lock, or unknown/orphan state | Inspect first; stop processes, release stale locks, or preserve evidence before deleting |

The worktree audit never migrates primary clones. Before any manual clone transition, verify dirty/untracked files, unpushed commits, remotes, and `git worktree list --porcelain`; never move a primary checkout while linked worktrees are registered.

Never use `rm -rf` as the normal cleanup path. Prefer `git worktree remove` commands emitted by the audit; direct directory removal is only for verified unregistered leftovers that `git worktree remove` cannot manage.

---

## Dev-process cleanup audit

Use the dev-process audit after smoke/dev-app tasks that launched localhost servers, or periodically when Node/Vite/Tauri/etc. processes look stale. Default mode is read-only and groups wrappers with child servers where detectable.

```bash
# Read-only report
pivan-harness dev-process-audit

# Print stop commands only for conservatively safe stale task groups
pivan-harness dev-process-audit --commands
```

Buckets intentionally separate safe cleanup from review/keep cases:

| Bucket                                                         | Meaning                                                                | Action                                                                                  |
| -------------------------------------------------------------- | ---------------------------------------------------------------------- | --------------------------------------------------------------------------------------- |
| `✅ SAFE STALE TASK PROCESS`                                   | Terminal unlocked task reference, task worktree cwd, and orphan signal | Review evidence, then use emitted process-group commands if appropriate                 |
| `🔒 KEEP — ACTIVE TASK/PR` / `🟡 KEEP — PRODUCTION/USER-OWNED` | Active task/PR or outside-workspace/user-owned process                 | Do not stop from generic cleanup                                                        |
| `⚠️ REVIEW — ...` / `❓ REVIEW — ...`                          | Ambiguous, dirty/unknown, or partial scan evidence                     | Inspect manually or use a repo-specific helper; record keep/cleanup reason before close |

Never use broad `pkill -f node`, `pkill -f npm`, or repo-name patterns. Repo-specific helpers may add their own allowlists via `.rh-dev-process-audit.json` / `.repohub-dev-process-audit.json`; ambiguous ownership stays review-only.
