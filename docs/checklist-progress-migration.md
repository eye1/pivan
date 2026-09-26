# Checklist progress rollout

Task progress is derived; no checklist percentage field is required. Legacy fields
remain readable but have no authority. Older installed helpers may reject the new
format or reinsert Progress. Do not migrate live task state until installation is
explicitly approved and compatible app/helper behavior is demonstrated.

## Source-first procedure

1. Deliver/review the source app, packaged runtime and scaffold baseline through a
   task PR. Align source-owned workspace guidance through its separate workspace PR.
2. Obtain installation/restart approval. Record installed build/commit and helper
   provenance, not just source-test evidence. On disposable fixtures prove native
   summary/GUI and CLI parity, metadata-free validation, cancellation, non-mutating
   sync, and authorized finalization without field reinsertion.
3. Pause/quiesce all writers of the selected workspace, including agents, automatic
   synchronization and editor saves. The migration's hash/inode comparisons reject
   stale plans but are not a distributed writer-lock protocol. Keep a recoverable
   workspace Git baseline; never overwrite foreign work to obtain cleanliness.
4. Preview an explicit root with the compatible packaged operation:

   ```bash
   pivan-harness run agent/rh-migrate-checklist-progress.py \
     --workspace "$PIVAN_WORKSPACE_ROOT" --preview "$PIVAN_TASK_SCRATCH/progress-inventory.json"
   ```

   Inventory covers direct `epics/E*/T*/checklist.md` and retained direct `vN`
   checklist files. It does not select a latest version or create legacy state.
   Scratch, content fixtures, clones and symlink targets are excluded. Review every
   skipped/ambiguous entry and each candidate diff: only top-level `**Progress:**`
   lines in the task metadata region after status are removed. Fenced examples,
   narrative history, other metadata and original line endings/bytes remain intact.
   Progress before status, unreadable/invalid UTF-8 and multiply-linked files stop
   application rather than guessing. Other historical shapes need explicit review.

5. Apply only the reviewed inventory while writers remain quiesced:

   ```bash
   pivan-harness run agent/rh-migrate-checklist-progress.py \
     --workspace "$PIVAN_WORKSPACE_ROOT" --apply "$PIVAN_TASK_SCRATCH/progress-inventory.json" \
     --writers-quiesced
   ```

   Active locks stop application. The executing task alone may use
   `--allow-owned-lock <workspace-relative-task-dir> --owner <workspace-git-user>`
   after reviewing its exact lock owner; foreign tasks must stop/release their own
   locks. This is not permission to delete/claim locks. No-follow descriptor writes
   check each reviewed file again and atomically replace only that file. A late
   conflict stops and reports already changed files; never blindly replay the old
   inventory. Review a fresh preview after partial application.

6. Regenerate summaries through compatible `sync-progress` per affected task and
   `index-audit --repair` as applicable. Never manually stage operational task-state
   changes into a feature PR. Verify preservation, derived summaries, harness checks,
   and a fresh second preview with zero changes. Old inventory replay is deliberately
   rejected after a change; repeatability uses a fresh reviewed inventory.
7. Re-enable writers only after demonstrating that supported verification, sync and
   fixture finalization cannot recreate the metadata. Record candidate/changed/skipped
   counts, exact runtime, validation, idempotence and remaining gates in task state.

No release, installation, restart, foreign-workspace migration or close authority is
implied by these commands. A source PR alone does not satisfy live migration acceptance.
