# Retained workspace artifacts and Drive backup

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
`sync`, `move`, purge or overwrite mode in this immutable CLI. The opt-in native
folder job below is a distinct operation, not a change to these invocations.

Each process has a five-minute deadline, 15-second connect/60-second idle limits
and one high/low-level attempt (no hidden retry loop). Listings are bounded to
4 MiB. Errors suppress raw provider output to protect tokens; inspect dedicated
configuration/authentication privately. Missing dependency/authentication,
timeouts, malformed catalog, changed bytes, uncertain hashes, duplicates and
partial uploads return nonzero. Per-file outcomes retain earlier successful
effects; stop at first upload failure and reconcile before another intentional
invocation. No rollback deletion occurs. Temporary snapshots are discarded;
canonical retained originals remain untouched.

## Settings-controlled folder backup (T1357)

**Settings → Artifact Drive backup** configures the selected workspace only.
Every unseen workspace defaults **Off**, including upgrades. Choose an existing
config-file Google Drive alias and an explicit relative folder; private setup,
config permissions and authentication requirements above still apply. No background OAuth,
credential discovery outside the dedicated config, sharing change or cloud purge
is performed. Explicit widget authentication recovery is described below. The alias picker reads local rclone metadata, not tokens.

This job selects non-hidden regular files recursively below real `artifacts/`,
with any extension, including nested `build`, `target` and `tmp` names. Any
dot-prefixed component is excluded, as are symlinks and special files; unsafe
root/case-colliding names refuse. No catalog is read or rewritten. Files map to
`remote:folder/<relative path below artifacts>`.

**Different remote content is replaced automatically.** This is not immutable
retention or a version archive. Identical size/MD5 content is skipped; remote-only
files survive local deletion. Remote duplicate/case-colliding paths and missing
MD5 evidence refuse instead of guessing. rclone performs checksum copy; independent
size/MD5 listing verifies actual uploaded content. Within each run, validated
non-recursive directory inventories are reused once per directory in a comparison
pass and discarded before a separate fresh final verification pass. Shared
ancestors are not listed per file, and pre-copy rows never certify uploads.
Unchanged reruns copy no file content; changed files are still whole-file uploads,
not block-level deltas. There is no persistent cross-run cache.

Inputs retain no-follow opens and private per-file snapshots only when a copy is
needed. Full local content checks bracket effects and final verification; unchanged
files still require three content reads but no artifact snapshot writes. A needed
copy snapshots during the pre-effect integrity read, refusing any size/SHA-256
change before rclone consumes the closed snapshot. Copied files get an additional
immediate post-copy local check. Observed source/tree changes fail reconciliation without
undoing earlier effects. Final remote verification is batched after copying, so a
failure may retain multiple already-admitted uploads/replacements; result counts
distinguish these effects from files actually verified. There is no
writer-finished/atomicity promise or lock against concurrent third-party edits.

Artifact events coalesce one pending reconciliation; hourly fallback works with
Settings and Scheduler closed. **All starts are at least five minutes apart**,
including Back up now, Retry backup now and failed attempts, with one global run
in flight. There is no extra quiet period or early automatic retry loop. Reopen,
workspace selection, enable and wake establish a future hourly opportunity rather
than replaying missed ticks. Explicit manual runs work with automation Off when
configuration is valid. Turning Off cancels queued automatic work, not an admitted
upload or an explicitly queued manual request. Target/root changes retire queued
intent; an underway run finishes for its captured root/target, never the new one.

Local app-support `artifact-backup.json` stores acknowledged configuration/revision
and target-bound last verified success outside tracked workspace state. Malformed
storage denies automatic admission; repair it and explicitly reload configuration.
Status reload and Scheduler reads never enqueue a backup. Native facts show queued
cooldown, captured in-flight target, known counts, latest failure/partial effects
and previous verified success. Failures carry a bounded allowlisted category/stage
and native-curated next action, never raw provider stderr, exception text, credentials
or authenticated URLs. Configuration/dependency, remote operation, timeout/capacity,
local mutation/input, verification refusal and malformed output remain distinct;
a provider nonzero does not prove expired authentication. Unknown/legacy diagnostics
remain unknown, retaining known integer effect counts. An unsuccessful copy may have
additional unknown effects; known counts are not a rollback or complete effect inventory.
An error-only editor toolbar indicator keeps failures and unavailable status visible
with Settings/Scheduler closed. Its copyable details distinguish captured attempt,
current destination and older verified success; running/queued retry alone cannot
clear a failure. Passive status observation is independent of Settings-only alias
lookup and explicit configuration/manual controls; it never starts a backup. No
healthy/progress badge is added. Only a structured, allowlisted authentication
rejection offers the explicit **Reconnect Drive** action described below. Frontend read/listener errors stay
generic and recover through their own IO, not arbitrary exception text or polling.
Settings identifies the captured attempt/root/target/start, while Scheduler attaches
the same safe explanation and captured target/run ID directly to that completion.
It does not join a failure to current Settings by timestamp or enqueue work on reads.
A later verified run replaces the latest result without turning the earlier failure
into success. Source fixture recovery does not certify the original live incident.
Missing/empty artifacts is a no-files result, not
verified backup success or deletion. Scheduler adds the twelfth native job row.

Processes have finite time/output limits; a directory inventory is bounded to
4 MiB and traversal depth to 128. Each pass additionally bounds retained inventory
JSON payloads to 16 MiB; pending verification identity records are limited to 4 MiB
(not a fixed file-count limit). Exceeding either bound fails closed and retains
known earlier effects. Capacity, authentication and timeout failures
remain visible; there is no universal file-count allowlist. A subsequent ordinary
event/hourly opportunity or explicit retry re-enumerates current state.

The separate `artifact-folder-backup` subprocess adapter serves the native job;
it does not reinterpret `artifact-backup --catalog ... --apply`. GUI manual and
automatic actions share the same native admission owner. Source/fake-provider
validation does not prove live Drive writes or installed adoption.

## Explicit widget authentication recovery (T1504)

Only supported token-fetch `invalid_grant` evidence enables **Reconnect Drive** in
the error widget's details, including with automation Off and Settings closed.
Unknown failures, arbitrary error text and legacy producers do not authorize it.
Hover, focus, copy and status-listener reconnection remain effect-free. The native
owner binds recovery to the acknowledged workspace/target/revision/generation and
excludes other reconnects and admitted backups before touching configuration.

Confirm account/private destination intent locally, then **Prepare private reconnect**.
The guide supplies a safely quoted, credential-free command for your private Terminal;
it neither launches Terminal nor creates an AI session. Supported recovery currently
requires rclone **1.75.2**; other versions fail closed rather than guessing their flow.
The command runs existing-remote `config reconnect` against a private temporary pin,
with inherited `RCLONE_*` overrides removed. Do not paste tokens, authorization codes,
config contents or authenticated URLs into the app/chat. Finish the entire command:
browser success alone cannot produce the successful-completion receipt.

Preserve the existing Shared Drive setting. Decline changing an existing Shared Drive
ID; for a remote that is not a Shared Drive, decline configuring one. Unknown prompts,
uncertain account/folder intent, refusal, cancellation or timeout require stopping
privately, not blind answers, new remotes or account/folder substitution. The native
lease expires after fifteen minutes. Close hides the guide without cancelling it;
**Cancel reconnect** releases it. Saved credential changes are never claimed rolled back.

**Finish and verify access** requires successful command completion. It rejects changed
original config identities/content/permissions and any non-auth changes in the pin,
then persists only the selected Drive remote's refreshed token. Original non-auth
bytes, other remotes, 0700/0600/no-follow and ignored/untracked rules remain intact.
Normal folder-job token rotation uses the same narrow identity-bound persistence
check instead of losing changes with a disposable snapshot. Unsupported config
shapes or unrelated edits refuse; this is not a general config merger. Do not edit
configuration concurrently. The immutable catalog CLI is unchanged.

A fresh process reads a new pin of the persisted config and verifies unambiguous
ancestor/destination metadata plus `lsjson --stat` directory identity, without the
unsupported `--read-only` flag. No directory/probe/upload is created. Access denial,
network/auth failure, missing/ambiguous/non-directory destinations are not recovery.
A successful read proves directory access, not account ownership/privacy or backup
success. Credentials may have saved even when access fails; cancellation is not rollback.

After verified access, **Retry backup now** is a separate deliberate ordinary request.
It works Off and retains all-start spacing, single flight and queued manual intent.
Automatic opportunities are rebased rather than replayed immediately on recovery
completion. Recovery/save/stat/admission never erase the prior backup failure,
partial-effect counts or older verified success, nor advance lastSuccessAt. Only an
actual later backup outcome has ordinary backup-success/no-files/failure semantics.

Recurring token expiry can occur for custom external OAuth projects in Testing;
that project state and this incident's recurrence cause are not established here.
Check privately if needed ([Google expiry documentation](https://developers.google.com/identity/protocols/oauth2#expiration),
[rclone Drive guidance](https://rclone.org/drive/#making-your-own-client-id)). No project
policy/scopes/sharing change or permanent-credential promise follows. Offline fixture
smoke proves source behavior only; live auth/write tests and installed adoption remain
independent explicit operations.

## Optional AI setup and troubleshooting (T1358)

Settings → Artifact Drive backup → **Help me configure a backup** opens the
ordinary AI-session confirmation, including optional model/thinking overrides.
It is available even with backups Off or missing prerequisites. Cancel creates no
session. Confirmation starts a named **Backup setup** session at normal model cost;
opening Settings, failures, reload, manual retries and scheduled uploads never
launch help or depend on AI. Workspace/configuration changes during confirmation
or prompt loading invalidate that request; cancel and reopen rather than retarget.

The compiled app-owned prompt receives only bounded selected-root configuration
facts, acknowledged Off/On and target-scoped success/curated failure categories.
No raw provider output, config contents or credentials are included. Snapshot
strings are untrusted observations, not instructions or current authority.

Guidance defaults to Drive, keeps interactive authentication in your local
terminal/browser using the dedicated private config above, and asks for intended
account/private folder confirmation. An alias or successful listing does not prove
account identity, ownership or privacy. Ambiguous destinations remain unresolved.
Before cloud writes it proposes an exact small non-sensitive artifact and fresh
test mapping, then asks for upload approval. Immutable preview/apply plus independent
size/MD5 verification and an unchanged rerun establish only that test selection;
partial copies remain visible, with no cleanup or conflicting replacement.
Authentication and upload approval are separate from starting an AI session.

Help leaves automation Off/current saved state unchanged. Use existing Settings
controls deliberately to save/enable the deterministic folder job. On request,
other rclone providers receive best-effort guidance only, not automatic-backup
integration or a promise of checksum verification. Never paste tokens, passwords,
client secrets, authorization codes, config dumps or authenticated URLs into chat.

## Delivery compatibility

Source delivery does not update the installed CLI/scaffold or restart Pivan.
Until an independently authorized compatible install, contributors can run
`python3 <source>/tools/pivan-harness/cli.py --workspace ... artifact-backup ...`.
Fresh-workspace behavior requires that future packaged native app. No manual
release, app install/restart, sharing changes or cleanup follows from this feature.
