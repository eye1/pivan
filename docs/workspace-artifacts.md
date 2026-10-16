# Retained workspace artifacts and manual Drive backup

A workspace-root `artifacts/E000N/TNNNN/` holds accepted large outputs outside Git.
It is **not** expiring `tmp/` scratch and must not live only in a disposable source
worktree. Fresh confirmed workspace creation creates an empty ignored directory;
open, select and clone do not migrate existing outputs. No tracked marker is added.
Small Markdown contracts, provenance, inputs and a metadata catalog stay in Git.
Ignored files are local-only until an actual backup is independently verified.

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
Preserve source scratch until local and remote verification. Never rewrite Git
history or recursively sweep epics. Rollback restores pointers deliberately and
never deletes retained local/cloud copies.

Catalog format (schema 1, no extra fields):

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

`sourcePath` is provenance only, never read by backup. Paths must be normalized,
relative and unique (including case), with no symlinked artifact component. This
initial narrow command accepts only PPTX/PDF/MP4/PNG at the exact hierarchy above,
1–1000 entries and a catalog at most 1 MiB; it is not an arbitrary-file uploader.
Credentials/configuration, raw stock and unrelated inputs are not artifacts.

## Optional setup and authentication

Install free [rclone](https://rclone.org/install/) separately; on macOS the
supported Homebrew command is `brew install rclone`. The helper requires rclone
1.70+ (implementation argv verified with 1.75.2). It never installs software,
launches OAuth or authenticates on invocation. The operator must complete Google
login through rclone's supported interactive configuration, not by pasting tokens
into chat. Review [Drive setup](https://rclone.org/drive/).

Before creating credentials, ensure these exact root rules are effective:

```gitignore
/artifacts/
/.pivan/artifact-backup/
```

Use only `<workspace>/.pivan/artifact-backup/rclone.conf`, with a **0700** private
directory, **0600** regular file, no symlinks and no tracked config. Never inspect
another credential store or overwrite an existing configuration. Run interactive
`rclone config --config <absolute-private-config>` privately with the operator;
select a dedicated Google Drive remote, not a shared-drive/backend alias. Verify
the intended account and private/operator-controlled root-folder identity before
cloud access. A dedicated new folder such as `pivan-workspace-artifacts` is
recommended. Existing ambiguous/duplicate folder names require disambiguation,
not sharing changes, replacement, or deletion. Keep account/folder identity
observations non-secret; never store tokens, config dumps or authenticated URLs.

## Preview, apply and verify

```bash
pivan-harness --workspace /absolute/workspace artifact-backup \
  --catalog /absolute/workspace/epics/E0005-example/content/artifacts.json \
  --destination dedicated-drive:pivan-workspace-artifacts \
  --config /absolute/workspace/.pivan/artifact-backup/rclone.conf --dry-run
# Inspect the complete selection; replace --dry-run with --apply to upload.
```

Omitting both flags means preview. The flags are mutually exclusive. Preview
reads remote metadata but creates no folders/uploads; authenticate **before**
preview. The destination must name a config-file Drive remote plus a relative
folder. The command removes the `artifacts/` prefix, preserving epic/task/name.
It clears inherited `RCLONE_*` overrides and never accepts arbitrary rclone flags.

Every local input is opened descriptor-relatively without following symlinks,
verified against size/SHA-256 and snapshotted into a private temporary directory
before cloud listing. Only these snapshots can reach rclone. Each remote ancestor
is listed non-recursively; duplicates/case collisions refuse. Existing files need
matching size **and MD5**, never size alone. Missing hashes/conflicts refuse the
whole preflight before uploads. Missing files use `copyto --immutable --checksum
--no-traverse`, then a fresh remote listing verifies size/MD5 and records file ID.
Local identities are rechecked before/after each effect. Remote-only content is
never deleted. A second preview/apply must show identical verified files, with no
new upload. SHA-256 is local/catalog identity; Drive MD5 is the comparison basis,
not a claim that Drive supplied SHA-256.

This is not an atomic lock against concurrent third-party Drive changes. Do not
edit the folder concurrently. Independent post-upload listing detects ambiguity
and reports failure rather than guessing. There is no recursive workspace upload,
`sync`, `move`, purge, overwrite mode or automatic/background job.

Each process has a five-minute deadline, 15-second connect/60-second idle limits
and one high/low-level attempt (no hidden retry loop). Listings are bounded to
4 MiB. Errors suppress raw provider output to protect tokens; inspect dedicated
configuration/authentication privately. Missing dependency/authentication,
timeouts, malformed catalog, changed bytes, uncertain hashes, duplicates and
partial uploads return nonzero. Per-file outcomes retain earlier successful
effects; stop at first upload failure and reconcile before another intentional
invocation. No rollback deletion occurs. Temporary snapshots are discarded;
canonical retained originals remain untouched.

## Delivery compatibility

Source delivery does not update the installed CLI/scaffold or restart Pivan.
Until an independently authorized compatible install, contributors can run
`python3 <source>/tools/pivan-harness/cli.py --workspace ... artifact-backup ...`.
Fresh-workspace behavior requires that future packaged native app. No manual
release, app install/restart, sharing changes or cleanup follows from this feature.
