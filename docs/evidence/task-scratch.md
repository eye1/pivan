# Evidence — Task scratch, terminal retention and legacy rollout

← [Task scratch, terminal retention and legacy rollout](../task-scratch.md)

How changes to this area were tested, rolled out or migrated. Review and maintenance
background only, not a required read; the guide owns current behavior.

## Source-first rollout

Category safety requires matching producers/resolver/scheduler/evidence readers/guidance. Recovery-hold removal likewise requires matching adoption: old writers may still emit the exact historical token, new readers ignore its former retention effect, and retired preserve callers now fail explicitly. Old readers can continue stranding genuine historical allocations. After separately authorized matching rollout, surviving genuine allocations use their original canonical Closed at, including overdue failed runtime/cache data at the next ordinary scheduled opportunity; no fresh grace, marker clearing or historical rewrite occurs. Deliberately necessary evidence must be selected before that rollout. Rollback can strand survivors again and cannot restore deleted data. An old uniform-root runtime can still remove newly categorized evidence at its old threshold: category receipts do not protect against that old reader. Source delivery grants no install/patch/restart. Rollback must preserve survivor evidence expectations rather than automatically reinstalling a shorter uniform-root policy; deleted data cannot be restored.

The one-time legacy task-local `tmp/` migration (inventory, register exceptions,
inactive-only cleanup) is complete, and its `task-scratch inventory|check|register-exceptions|cleanup`
subcommands were removed in T1743. An already-registered exception file is still honored.
Any remaining task-local `tmp/` is reported by `validate-harness`; move still-needed files
to the task's canonical scratch by hand.

The core pass of `validate-harness` also checks root-only scratch. New/non-exempt legacy paths produce remediation diagnostics; previously recorded, still-protected exceptions are reported as pending quiescence. Exceptions cease to validate after inode replacement or terminal quiescence. This legacy cleanup command remains explicit and inactive-only; it does not perform root-scratch retention, content migration, other-workspace mutation or physical-worktree relocation.

Screenshot: not applicable — filesystem assertions and real shell export/cleanup evidence prove this behavior more directly than UI images. See [contributor validation](../development-testing.md#validation) and the active workspace/task policy for delivery gates.
