# Retained workspace artifacts

The selected primary workspace's `artifacts/E000N/TNNNN/` holds retained task
inputs, attachments and outputs, including small Markdown/text.
It is Git-ignored retained storage, **not** expiring `scratch.noindex/` scratch. Resolve the
primary workspace and exact canonical task; never retain copies only in a disposable
source/workspace feature worktree. Ordinary artifact writes need no Git commit,
feature worktree, PR or close-time durability inspection. Source/docs/config and
tracked migration changes still use their normal task feature-worktree/PR policy.
The separate [explicit workspace-maintenance command](pivan-harness-cli.md#explicit-workspace-maintenance-publication-t1740)
may publish genuinely approved exact-path non-code epic reference maintenance without
a new task/PR; it does not publish ignored artifacts, revive task-content or authorize
migration, policy/safety changes, source delivery or automatic content sync.

Guided Create submitted screenshots are temporary evidence, not retained artifacts:
resolve each canonical ticket with
`pivan-harness task-scratch path <absolute-new-task-path> --category evidence --create`
and use its returned directory's `input-images/`. These local-only copies expire with
configured evidence/default scratch cleanup; links can later break, so preserve
essential interpretation in durable task text.

Artifacts are local-only and are not protected by Git sync. You may independently
back up the workspace artifacts folder using rsync or any tool you choose.

Root task contracts/control state (checklist, plan, trace, tech-spec, friction,
Kanban and locks) remain in the task packet and retain operational sync. Keep small
links/provenance there, not duplicated attachments. Epic `content/` remains tracked
reusable cross-task knowledge. Deliberate promotion from artifacts uses a reviewed
copy and source PR, not mandatory close-time duplication or `git mv` of ignored data.

Task `content/` is a retired destination. Existing bytes and links remain readable
in Workspace and, when present, the **Legacy content** resource shortcut. Opening,
selecting, starting or closing a task never migrates/deletes legacy content.
The [legacy command](pivan-harness-cli.md#explicit-local-task-content-commits) is a
nonzero, no-write retirement response, not persistence success. Close no longer
requires legacy attachments to be committed; independent target, writer/lock,
lifecycle, scratch hygiene and real Git safety still bind. Operational sync never
stages task content or artifacts. Existing local-ahead commits remain subject to
[explicit history reconciliation](git-workflows.md#retained-content-publication-and-primary-reconciliation).

## Shared local resources

Not everything retained belongs to one task. Place shared local resources by kind:

- **Shared tool environments** (Python venvs, Node trees, CLI tool installs and the
  scripts that drive them) go in the workspace's hidden `.tools/<name>/`.
- **Task-local dependency trees** go in that task's scratch
  (`scratch.noindex/<epic>/<task>/`, rebuildable bulk in `disposable/`). A tree that
  several tasks share goes in `.tools/`.
- **Stored skills and shared folders** stay in `artifacts/`, for example
  `artifacts/skills/`. A skill stored there is not loaded by any session.

Nothing dependency-like goes in `artifacts/`. The reason is Spotlight: macOS skips
only hidden names and `*.noindex` folders, and ignores `.metadata_never_index`
markers, so thousands of dependency files under `artifacts/` keep `mds` busy, while
task outputs there should stay searchable. Both `.tools/` and `artifacts/` are
Git-ignored and local-only; neither is protected by Git sync.

New workspaces get an empty `.tools/` and a `.gitignore` line `/.tools/`.
`pivan-harness bootstrap` creates a missing `.tools/` and warns when it is not
ignored; it never edits `.gitignore`. `pivan-harness doctor` reports a missing or
unignored `.tools/` and leftover `artifacts/tools/` entries without changing
anything. Moving existing tools is a one-time manual step: recreate a venv in its
new place from a recorded `pip freeze` (its scripts embed absolute paths), and move
other tools on the same volume. `storage-report` lists `.tools/` items as kept, and
`storage-remove` and scheduler retention never remove them.

Two optional indexes say what each resource is, how to use it and how to recreate it:
`.tools/README.md` for tools and `artifacts/README.md` for skills and shared folders,
with a link to the tools index. Pivan does not create, read or seed either file
(storage cleanup only reads `artifacts/README.md` to keep listed entries). The first
session that adds a resource creates the index; later sessions keep it current. The
workspace `AGENTS.md` tells sessions to check both before installing a tool or library.

## Deliberate migration

For each explicitly selected file, record original relative path, destination,
size and SHA-256; verify originals, copy exclusively into the canonical selected
workspace, then verify the destination before removing any tracked original in a
feature PR. Identical destinations may be reused; collisions/changed bytes stop.
For the explicitly authorized paired selected-workspace migration,
hash-verified primary-workspace copies, preserved Git history and documented recovery
replace the independent-backup prerequisite; independent backup is optional. Preserve
source/recovery data until local copies and Git recovery are verified. This is not
a waiver of other copy, integrity, ownership or explicit safety obligations. Never
rewrite Git history or recursively sweep epics. Rollback restores pointers
deliberately and never deletes retained local/cloud copies.

Existing catalog format (schema 1, no extra fields) remains useful provenance:

```json
{
  "schemaVersion": 1,
  "artifacts": [
    {
      "sourcePath": "epics/E0005-example/T0001-example/content/output.pdf",
      "artifactPath": "artifacts/E0005/T0001/output.pdf",
      "sizeBytes": 123,
      "sha256": "0123456789abcdef0123456789abcdef0123456789abcdef0123456789abcdef"
    }
  ]
}
```

`sourcePath` is provenance only. Paths should remain normalized, relative and
unique (including case), with no symlinked artifact component. Credentials,
configuration, raw stock and unrelated inputs are not attachment-migration scope.

## New attachment integrity

Validate exact selected-primary/task membership and no-follow source/destination
components. Treat submitted paths/manifests as data, use safe generated names and
exclusive creation. Read back size/SHA-256 before linking each accepted copy from
the task; same-byte destinations may be reused only after verification. Differing
collisions preserve originals and refuse or use a proven collision-safe fresh name.
Never force-add ignored bytes or copy secrets. For temporary guided Create images,
apply the same integrity checks to independent copies in each resolver-returned
evidence directory's `input-images/`, separate from generated `screenshots/` smoke.
Inspect the accepted task copies and preserve provenance, verification and essential
interpretation in checklist/spec/trace text. Missing/mismatched copies, unsafe or
nonignored destinations and broken pre-expiry links block readiness. See
[the full screenshot contract](session-launch-workflows.md#screenshot-intake).
Native composer/session cleanup owns only its temporary staging, never task-specific
evidence copies or retained artifacts. Task copies outlive that cleanup and handoff
only until ordinary scheduler-owned scratch expiry; no image-specific hold is added.

Submitted guided Create images are therefore temporary evidence, not retained artifacts;
the artifact rule otherwise remains unchanged. Genuine retained attachments, existing artifact copies and historical links remain
unchanged; no migration or cleanup is implied.

<a id="backup-retirement-t1684"></a>

## Backup retirement

Pivan provides no artifact backup: automatic/manual transfers, Settings,
status/recovery, Scheduler enrollment, AI setup help, and both `artifact-backup`
and `artifact-folder-backup` CLI commands have been removed. No replacement backup
is supplied. Arrange any future backup independently; ignored artifacts are not
protected by Git sync.

Existing artifacts, catalogs, remote backup copies and external credentials are
preserved. Old app-support `artifact-backup.json` and dedicated private configs
are unread inert leftovers, not migrated, parsed or deleted. Keep these exact
root ignore protections, including in fresh workspaces:

```gitignore
/artifacts/
/.pivan/artifact-backup/
```

Do not inspect, remove, revoke or rewrite credentials merely because the feature
is retired. Historical task packets and published release notes remain provenance.

Apply [runtime adoption](components-overview.md#runtime-dependencies-and-delivery)
to old app/CLI participants. Reverting to an older binary can reactivate its saved
enabled backup setting; no data migration or persistent retirement marker prevents
that rollback behavior.
