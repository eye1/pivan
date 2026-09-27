# Task scratch, terminal retention and legacy rollout

New task scratch belongs only under `<workspace>/tmp/<epic-id>/<task-id>/`, independent of slugs, CWD and source-repository location. Example: `tmp/E0005/T0898/`. Root `tmp/` remains ignored; task state and tracked `content/` remain in the task folder. Atomic state-file replacement temporaries and OS/build-tool internals are not task scratch; do not change global `TMPDIR`.

```bash
PIVAN_TASK_SCRATCH=$(pivan-harness task-scratch path "$PIVAN_TASK_PATH" --create)
pivan-harness task-source-setup "$PIVAN_TASK_PATH"
git -C "$PIVAN_TASK_SCRATCH/source-worktree" status --short --branch
```

Updated Pi Bash context exports `PIVAN_TASK_SCRATCH` without creating it. Source setup lazily creates `source-worktree` and `source-worktrees/<normalized-repo>` aliases under that root. Physical Git worktrees remain in their app-owned location. Root aliases win; one-repo defaults and indexed multi-repo variables preserve their meanings. Multi-repo metadata never gets a default merely because only one alias is currently available. Invalid/unknown task context resets exports instead of guessing.

## Automatic terminal-task retention

With a matching app/runtime installed, Pivan evaluates the selected workspace when it opens and daily while it remains open. This lifecycle does not require Pi sessions, Remote CI requests or local Check readiness. Workspace replacement/close cancels further deletions; a filesystem/Git operation already started finishes and reports its outcome. Wake does not queue missed daily sweeps. Existing clean-at-close worktree cleanup remains valid; seven days is the fallback for leftovers, not a mandatory minimum storage period.

Done and Cancelled tasks become **age-eligible** after seven full days from a trustworthy latest terminal transition. Modification times and display completion dates are never retention clocks. Missing/uncertain terminal dates receive a persisted seven-day first-observed grace period. Reopening, changed lifecycle provenance or resource admission newer than the recorded terminal timestamp invalidates the old clock. Unbound Pi sessions conservatively invalidate workspace-wide uncertain history. Dirty/uncommitted, malformed, conflicting or future state is preserved rather than guessed.

Age never overrides safety. Live sessions/process handles, task/Git locks, unresolved Remote CI, dirty/untracked/unmerged worktrees, tracked scratch, nested repositories, redirected paths, shared ownership and unavailable probes all cause explicit skips. Native writers, Pi sessions and packaged helpers share an advisory lease on the **workspace directory inode**, outside all deletion candidates; retention requires exclusive admission. Read-only probes allocate no lock files. Planning uses shared admission and a batched Git-history snapshot; each deletion takes exclusive admission and freshly rechecks its task. A separate maintenance-directory inode lease serializes sweeps without blocking writers for the whole scan. Owned Pi process-group receipts preserve resources for surviving background helpers after the Pi parent/app exits, even with a different cwd; receipts retire only after a successful quiescence probe. Older/unknown app or Pi participants cannot demonstrate compatible coordination and block apply. Never remove or replace workspace/state directories to bypass this protection.

New task worktrees carry an exclusive owner receipt bound to their Git registration and task/workspace filesystem identities. Historical unowned worktrees are not silently adopted: reuse marks them nonexclusive, and retention preserves them for explicit review. Conflicting task metadata/aliases also preserve the worktree. Removal requires fresh clean state and current remote-base reachability, or authoritative exact-head merged-PR evidence plus reachable merge commit. Only ordinary `git worktree remove` is used; **local and remote branches and primary clones are never deleted**. Failed/skipped worktrees retain their scratch evidence and aliases.

Eligible root scratch is removed with no-follow, descriptor-relative traversal. Temporary symlinks are unlinked, never followed. Tracked task documents/content and committed evidence remain; ignored logs, screenshots, downloads and other local scratch **intentionally expire without archiving**. Keep evidence that must survive in the task's durable documentation or committed source/PR artifacts before closing.

```bash
# Read-only age/state inspection; neither deletion nor first-seen grace persistence.
pivan-harness task-retention inspect
# Explicit selected-workspace sweep with the same fresh safety checks as the app.
pivan-harness task-retention apply
```

These commands accept no arbitrary deletion paths or clock overrides. Inspection reports age eligibility, not advance permission to delete; apply always repeats ownership/state/live-use checks. Results distinguish deleted, retained, skipped, failed and cancelled outcomes. Workspace-local bookkeeping lives in ignored `tmp/.pivan-maintenance/retention-v1.json`, with admission generations and Pi process-group receipts alongside it. The ledger retains unknown-date grace and reopened/missing-identity tombstones across restarts, plus the latest 200 bounded operation records and a bounded last-sweep summary. Trusted timestamps also require committed provenance showing that the latest terminal boundary introduced that transition; uncertain/imported history receives grace. Corruption, unavailable storage or the 100,000-record safety ceiling preserves resources and reports a diagnostic. Do not discard the ledger to make old resources eligible. Partial failures remain retryable after fresh checks on a later daily sweep; there is no tight retry loop.

Idle Remote CI observation validates metadata without creating task scratch or operation locks. Actual observation/delegated mutation still serializes, reloads authoritative metadata and retains stale-delegation/malformed-state diagnostics.

Sources also offers a [confirmed worktree-only removal](sources-browser.md#confirmed-worktree-removal) for exclusively owned terminal-task worktrees. It shares target ownership/Git safety proofs and maintenance serialization, but uses shared workspace participation and target task-writer/file-use checks instead of requiring global session/process quiescence. Unrelated connected/idle sessions do not block this manual action. It does not run the age-based sweep or delete scratch/aliases/branches. Confirmation is invalidated by changed task/owner/inode/HEAD evidence. Admission/live-use refusals are surfaced to the operator; age alone cannot fix them. This explicit path does not change the seven-day automatic policy, legacy-owner preservation or default sweep schedule.

Delivery requires a later matching packaged app/harness installer and normal relaunch. A source PR does not change already-running sessions or install/restart the operator app. No daemon, background work after app exit, automatic release/install or new retention settings UI is introduced.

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

`validate-harness-core` also checks root-only scratch. New/non-exempt legacy paths produce remediation diagnostics; recorded, still-protected exceptions are reported as pending quiescence. Exceptions cease to validate after inode replacement or terminal quiescence. This legacy cleanup command remains explicit and inactive-only; it does not perform root-scratch retention, content migration, other-workspace mutation or physical-worktree relocation.

Screenshot: not applicable — filesystem assertions and real shell export/cleanup evidence prove this behavior more directly than UI images. See [agent task workflow](agent-task-workflow.md) for delivery gates.
