# Root task scratch and legacy rollout

New task scratch belongs only under `<workspace>/tmp/<epic-id>/<task-id>/`, independent of slugs, CWD and source-repository location. Example: `tmp/E0005/T0898/`. Root `tmp/` remains ignored; task state and tracked `content/` remain in the task folder. Atomic state-file replacement temporaries and OS/build-tool internals are not task scratch; do not change global `TMPDIR`.

```bash
PIVAN_TASK_SCRATCH=$(pivan-harness task-scratch path "$PIVAN_TASK_PATH" --create)
pivan-harness task-source-setup "$PIVAN_TASK_PATH"
git -C "$PIVAN_TASK_SCRATCH/source-worktree" status --short --branch
```

Updated Pi Bash context exports `PIVAN_TASK_SCRATCH` without creating it. Source setup lazily creates `source-worktree` and `source-worktrees/<normalized-repo>` aliases under that root. Physical Git worktrees remain in their app-owned location. Root aliases win; one-repo defaults and indexed multi-repo variables preserve their meanings. Multi-repo metadata never gets a default merely because only one alias is currently available. Invalid/unknown task context resets exports instead of guessing.

## Source-first rollout

1. Deliver and review the app/runtime/scaffold baseline before workspace guidance alignment. Normal operators need a released unified installer/reinstall; contributors can rebuild/relaunch the matching source app and harness. Do not patch the installed runtime inline or silently replace running sessions.
2. Inventory the exact selected workspace. This reads direct canonical task tmp entries only and probes process-open paths with `lsof`; failed/incomplete probes stop rather than authorizing deletion. Git tracked paths, physical `.git` markers, locks, nonterminal/conflicting/malformed state and possible live use are protected. No age heuristic grants deletion permission.
3. Review and register **only pre-existing active exceptions** before enforcing root-only checks. Registration writes ignored workspace operational metadata at `tmp/task-scratch-legacy.json`, keyed by exact task path and filesystem identity, and refuses to overwrite an existing registry. An unknown status is preserved but not exempted. This is a bounded rollout snapshot, not a permit for all active tasks to create tmp. Registry changes require another explicit reviewed rollout decision, not an automatic refresh.
4. Align workspace guidance via its separate PR. Confirm old writers cannot recreate deleted paths; retain active legacy data until safe quiescence. Existing sessions continue under their captured runtime context; never delete their aliases or worktrees to force migration.
5. Rerun fresh inventory and explicitly apply inactive-only cleanup. Completed/cancelled status alone is insufficient. Apply checks process/state/path facts again for every candidate and pins ancestors with no-follow directory descriptors. Directory aliases are unlinked, not traversed. Errors report residuals and exit nonzero; inspect them rather than retrying blindly. New state/path conflicts are preserved and require review.
6. Record actual deleted/preserved counts and exact protected references in durable task state. Historical inactive evidence is intentionally deleted, not migrated or archived. Do not rewrite old traces to imply it survives. Run a final inventory and root-only check; active registered exceptions may remain until later safe cleanup.

```bash
pivan-harness task-scratch inventory > "$PIVAN_TASK_SCRATCH/legacy-inventory.json"
# Review the inventory before either explicit mutation:
pivan-harness task-scratch register-exceptions --inventory "$PIVAN_TASK_SCRATCH/legacy-inventory.json"
pivan-harness task-scratch cleanup --inventory "$PIVAN_TASK_SCRATCH/legacy-inventory.json" # dry-run
pivan-harness task-scratch cleanup --inventory "$PIVAN_TASK_SCRATCH/legacy-inventory.json" --apply > "$PIVAN_TASK_SCRATCH/cleanup-result.json"
pivan-harness task-scratch inventory > "$PIVAN_TASK_SCRATCH/legacy-after.json"
pivan-harness task-scratch check
```

`validate-harness-core` also checks root-only scratch. New/non-exempt legacy paths produce remediation diagnostics; recorded, still-protected exceptions are reported as pending quiescence. Exceptions cease to validate after inode replacement or terminal quiescence. Cleanup is explicit and inactive-only; no automatic retention, content migration, other-workspace mutation or physical-worktree relocation is provided.

Screenshot: not applicable — filesystem assertions and real shell export/cleanup evidence prove this behavior more directly than UI images. See [agent task workflow](agent-task-workflow.md) for delivery gates.
