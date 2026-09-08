# Four-digit task identity and offline migration

Canonical task IDs are ASCII **T0001–T9999**. Explicit `T001`, `T0000`, `T10000`, Unicode digits and trailing junk are invalid. Bare numeric selectors may normalize to four digits; explicit legacy IDs never do. Allocation preserves gaps, uses the greatest existing number and fails without mutation after T9999. Mixed or malformed workspaces require migration rather than silent omission.

Upgrade the app, packaged harness and scaffold together. The harness ships `runtime/task-identity-protocol.json`; native Pi startup refuses a mismatched runtime before spawning a writer. `pivan-harness doctor --json` reports `taskIdDigits` and protocol availability. Contributor smoke must select the corresponding source `PIVAN_HARNESS_RUNTIME_ROOT` **and matching CLI entrypoint** (for example a source CLI shim on PATH), then verify doctor reports the intended package/runtime. A runtime override alone does not upgrade an old installed launcher. This is not a product release or an installation claim.

## Historical evidence is not selector compatibility

Migration writes `.pivan/task-id-associations.json`:

```json
{
  "schemaVersion": 1,
  "paths": {
    "epics/E0001-example/T001-example": "epics/E0001-example/T0001-example"
  }
}
```

Readers validate the exact numeric/epic/slug bijection and real destination. Receipts keep their original publication path **paired with its original Git commit**, while projecting canonical task facts. Resumed-session inference and hygiene may consult these scoped associations; original Pi JSONL, session labels, recorded feature branches, PR URLs and publication evidence are not rewritten. New task source setup reuses recorded branches rather than inventing renamed worktrees.

The schema-owned `historicalExecutionEvidence` archive in Kanban keeps its original field/value/reason records, including former task paths; malformed archives are rejected. This provenance is not a canonical selector or live task binding. Structured Git branch/ref fields also remain opaque.

Historical release fragments and published source-provenance labels may retain their original IDs. New task/PR-asset/release writers require four digits. Recorded artifact basenames, `.github/pr-assets/` locators, Git-ref locators and repository `_worktrees/` paths retain their spelling even outside the current inventory. Their enclosing selected-workspace task directories still migrate; locator-like components in the selected root itself do not exempt descendant task paths.

The planner collects opaque identifiers from their structured JSON owners and preserves matching narrative occurrences. An identifier that coincides with a task identity cannot exempt canonical task references. Recorded opaque identifiers or repository/Git-ref locators in `taskId`, `taskPath` or `taskLink` instead produce unresolved findings: repair proven live bindings and retain original values as provenance rather than masking them with narrative exemptions. JSON collection and rewriting share the same preimages; symlinked inventory inputs are rejected before reading.

## Prepare a reviewed migration

1. Deliver and validate the compatible source/runtime first. Work only on the explicitly selected workspace; inventory every epic and task, including the migration ticket.
2. Prepare an app-owned workspace **feature worktree** through the normal PR path. Keep primary checkouts on their base branch. Resolve scaffold alignment in that worktree without discarding local customizations.
3. Select a stable external manifest/backup directory, outside the workspace being renamed and outside the migration task's changing path.
4. Run the planner (dry-run is the default):

```bash
pivan-harness migrate-task-ids \
  --workspace-root /exact/workspace-feature-worktree \
  --reference-root /exact/selected-live-workspace \
  --manifest /exact/external-backups/task-ids-plan.json
```

`--reference-root` identifies live absolute references while preparing the reviewed feature worktree. Without it, references use the selected `--workspace-root`. The planner inventories Git-tracked and unignored durable files, not ignored scratch or arbitrary app-data roots. It refuses collisions, missing checklists/INDEX identities, unsafe paths and unclassified references. It never overwrites an existing manifest.

The versioned manifest contains workspace/HEAD identity, exact task and file inventories, SHA-256 fingerprints, complete preimages/afterimages **for rewritten files**, preserved exceptions and unresolved candidates. Unchanged opaque artifacts and immutable transcripts retain hashes, not redundant embedded payloads. Their bytes are never rewritten. A small append-only `<manifest>.journal.jsonl` accompanies application/recovery; backups are durable before mutation. Keep both artifacts private and together.

## Exact reference classifications

Unresolved findings are not permission to ignore a file. Inspect each semantic reference and provide a JSON array via `--classifications /exact/reviewed-rules.json` on a **fresh** dry-run. Each rule requires `path` (inventoried relative file), `sha256` (exact preimage) and a specific `reason`.

- Text: `oldText` must occur exactly once; `action` is `preserve` or `pad`. Padding still preserves URLs.
- JSON narrative: add `jsonKey`; `oldText` must equal the complete string value. Only explicit narrative fields such as `handoffEvidence`, `notes` and `reason` are allowed. ID/path fields cannot be exempted this way.
- Opaque artifacts: `action: "preserve-file"` is available only for reviewed non-text artifacts. Raw compressed-byte matches are not proof of semantic task references; inspect the artifact as needed.
- Immutable JSONL does not accept rewrite classifications.

Qualified references retain their epic scope even when followed by Markdown delimiters or prose punctuation; an unknown foreign epic never falls back to the containing file's epic.

Review proposed rewrites as well as unresolved findings: explicit rejected-ID examples and migration before/after narratives need preservation rules, not automatic padding of every historical number. Stale fingerprints, unmatched/ambiguous anchors, unknown full task slugs and blanket text-file exemptions fail closed. Refresh rules after any changed input. Preserve artifact basenames and foreign workspace references; never silently repair a different workspace.

## Apply, recover and cut over

Prove apply/recovery and GUI behavior on a disposable fixture first. `--writers-paused` is an **acknowledgment, not writer control**: independently prove that GUI, dispatcher/Pi, native sync and other writers cannot modify the target. Task locks block application. The command also holds a repository-wide advisory migration lock; that does not stop existing clients that do not share the lock.

```bash
pivan-harness migrate-task-ids \
  --workspace-root /exact/workspace-feature-worktree \
  --manifest /exact/external-backups/task-ids-plan.json \
  --apply --writers-paused

# Interrupted apply is never restarted. Recover using its original manifest.
pivan-harness migrate-task-ids \
  --workspace-root /exact/workspace-feature-worktree \
  --manifest /exact/external-backups/task-ids-plan.json \
  --recover --writers-paused
```

Apply requires the reviewed preflight HEAD, file inventory and fingerprints to remain unchanged, with no unresolved references. Writes and directory renames are atomic/fsynced. Recovery infers actual filesystem state even if interrupted between mutation and journal append, and refuses to overwrite concurrent changes or later commits. A completed apply is idempotent only while its recorded task inventory and content still agree.

Deliver workspace changes through the reviewed PR path. A live primary receives the reviewed migration by ordinary protected-branch-safe synchronization, **not** by bypassing the feature-worktree apply gate. Coordinate writer quiescence across merge/sync and compatible app relaunch. A self-renaming active ticket requires a stable independent runner and recoverable session handoff; if that cannot be proven, stop before cutover.

Git synchronization does not move ignored scratch or locks from old task directories. Inventory retained data and task-contained symlinks separately, and prove a journaled reconciliation/recovery mechanism with collision and late-write guards. Preserve recorded external worktree identities; inspect nested repository topology before moving retained directories. The feature-worktree migration command is not this live-primary coordinator.

Before resuming writers, verify counts, numeric/epic/slug identity, statuses/dependencies, canonical schemas, navigation/links, classified exceptions and historical associations. Run the updated full-workspace INDEX/harness validators, then smoke actual discovery, checklist refresh, navigation and resumed Kanban/cockpit associations. Keep PR/commit, runtime, manifest, recovery and inspected screenshot evidence. No release/tag/distribution permission is implied by migration.
