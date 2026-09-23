# Workspace Hygiene — Cleanup Audits

Use `pivan-harness worktree-audit` and `dev-process-audit` after repo-changing/dev-smoke tasks or periodically. Both are part of `rh-task/task-lifecycle.md` close guidance. Audits are read-only by default; review ownership evidence before cleanup.

## Worktree cleanup audit

Primary clones: `${PIVAN_REPOSITORIES_ROOT:-$HOME/Library/Application Support/com.pivan.app/repositories}/<repo>`. Task worktrees: separate app-owned `~/Library/Application Support/com.pivan.app/worktrees/<repo>/<task-or-branch>` by default. Legacy `<workspace>/repos/_worktrees` is scanned only if it still exists during migration.

```bash
pivan-harness task-worktree --repo <repo-name> --branch <feature-branch>
pivan-harness worktree-audit                  # read-only canonical/residual-legacy report
pivan-harness worktree-audit --migration-plan  # read-only legacy plan
pivan-harness worktree-audit --commands        # commands for safe bucket
pivan-harness worktree-audit --apply --safe-only
```

| Bucket                                          | Evidence / action                                                                                                                                                        |
| ----------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------ |
| `✅ SAFE TO REMOVE`                             | Clean, merged/closed PR or terminal-task proof; eligible for `--apply --safe-only` or emitted commands                                                                   |
| `🔒 KEEP — ACTIVE TASK` / `🟡 KEEP — ACTIVE PR` | Current task/open PR owns it; do not remove                                                                                                                              |
| `⚠️ REVIEW — ...` / `❓ REVIEW — ...`           | Dirt/untracked files, running process, stale lock or unknown/orphan ownership; inspect, stop eligible processes/release stale locks or preserve evidence before deleting |

The audit never migrates primaries. Before a manual clone transition, check dirt/untracked files, unpushed commits, remotes and `git worktree list --porcelain`. Never move a primary with linked worktrees registered.

Prefer emitted `git worktree remove` commands, not `rm -rf`. Direct directory removal is only for verified unregistered leftovers Git cannot manage.

## Dev-process cleanup audit

Use after tasks launching localhost servers or for stale Node/Vite/Tauri processes. Wrappers and children are grouped where detectable.

```bash
pivan-harness dev-process-audit             # read-only
pivan-harness dev-process-audit --commands  # conservative safe stale groups only
```

| Bucket                                                         | Evidence / action                                                                                                          |
| -------------------------------------------------------------- | -------------------------------------------------------------------------------------------------------------------------- |
| `✅ SAFE STALE TASK PROCESS`                                   | Terminal unlocked task, task-worktree cwd and orphan signal; review, then use appropriate emitted process-group commands   |
| `🔒 KEEP — ACTIVE TASK/PR` / `🟡 KEEP — PRODUCTION/USER-OWNED` | Active task/PR or outside-workspace/user-owned process; never stop through generic cleanup                                 |
| `⚠️ REVIEW — ...` / `❓ REVIEW — ...`                          | Ambiguous/dirty/unknown/partial evidence; inspect manually or with repo helper and record keep/cleanup reason before close |

Never use broad `pkill -f node`, `pkill -f npm` or repo-name patterns. Repo helpers may supply `.rh-dev-process-audit.json` / `.repohub-dev-process-audit.json` allowlists; ambiguous ownership remains review-only.
