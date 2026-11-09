# Retained workspace artifacts

A workspace-root `artifacts/E000N/TNNNN/` holds accepted large outputs outside Git.
It is **not** expiring `tmp/` scratch and must not live only in a disposable source
worktree. Fresh confirmed workspace creation creates an empty ignored directory;
open, select and clone do not migrate existing outputs. No tracked marker is added.
Small Markdown contracts, provenance, inputs and a metadata catalog stay in Git.
Ignored files are local-only unless independently backed up outside Pivan.

Task `content/` primarily holds small Markdown and other textual inputs/outputs.
Large files (including large text) and binary retained outputs belong in canonical
`artifacts/E000N/TNNNN/`, with small tracked links/provenance in the task. Scratch
remains in `tmp/`; no numeric size or extension gate or automatic migration is
introduced. Use the explicit [task-content commit](pivan-harness-cli.md#explicit-local-task-content-commits)
action for current-task tracked content. Canonical close requires its local Git
commit, not a push or another ticket's clean tree; excluded untracked content must
be deliberately relocated or its exclusion corrected, never silently force-added.

## Deliberate migration

For each explicitly selected file, record original relative path, destination,
size and SHA-256; verify originals, copy exclusively into the canonical selected
workspace, then verify the destination before removing any tracked original in a
feature PR. Identical destinations may be reused; collisions/changed bytes stop.
Preserve source scratch until local and independent backup verification. Never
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
configuration, raw stock and unrelated inputs are not retained outputs.

## Backup retirement (T1684)

Pivan no longer provides artifact backup: automatic/manual transfers, Settings,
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

Source delivery does not disable an old installed/running app or CLI. Compatible
release/install/restart requires separate authorization. Reverting to an older
binary can reactivate its saved enabled backup setting; no data migration or
persistent retirement marker prevents that rollback behavior.
