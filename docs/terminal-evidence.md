# Draft terminal evidence declarations (v1)

`pivan-harness terminal-evidence` records explicit session reports without changing
readiness. It does **not** run tests, interpret explanation text, select a readiness
mode, change Kanban, clear failures, grant consent, merge or close a task. Existing
legacy consumers ignore the draft, including damaged drafts. Later structured
activation must require compatible consumers and must not silently fall back to
prose; this command provides no activation mechanism.

## Commands and capability boundary

```bash
pivan-harness --workspace "$WORKSPACE" terminal-evidence capabilities
pivan-harness --workspace "$WORKSPACE" terminal-evidence record "$TASK" \
  --source "pivan=$SOURCE" --input tmp/E0005/T1204/candidate.json --expect absent
pivan-harness --workspace "$WORKSPACE" terminal-evidence validate "$TASK" \
  --source "pivan=$SOURCE"
```

`TASK` is the absolute canonical task directory. `SOURCE` is an explicitly selected
absolute Git root (task-source-setup aliases are accepted at this boundary and
canonicalized). Repeat `--source name=/absolute/root` for multiple repositories.
The selected repository must have `origin` and an existing HEAD; source roots,
origin strings, revisions and actual dirty booleans must match the payload exactly.
This is identity checking, not a network fetch or approval of that origin.

`capabilities` returns:

```json
{
  "protocol": "pivan-terminal-evidence",
  "versions": [1],
  "storage": "terminal-evidence.json",
  "modes": ["draft"],
  "readiness": false
}
```

Storage is exactly `<task>/terminal-evidence.json`, not `kanban.json`. It is the
single draft record, not a journal or second source of lifecycle truth. Source
packaging includes the command/module; older installations lack the capability.
Source CLI success does not establish installed adoption. No release/install is
performed by these commands.

## Wire contract

All objects have exact keys; duplicate JSON keys, unknown fields/versions, duplicate
ids, booleans in integer fields and oversized inputs refuse. The envelope is at
most 1 MiB; declaration and receipt arrays each allow at most 128 entries. Strings
are nonempty and bounded to 8192 characters; ids use `[A-Za-z0-9][A-Za-z0-9._-]{0,127}`.

The input has these fields (all required):

| Field | Meaning |
| --- | --- |
| `schemaVersion` | Integer `1` |
| `mode` | Exactly `draft`; `active` is unsupported |
| `workspace` | Canonical absolute selected workspace root |
| `task` | Full workspace-relative `epics/Edddd-slug/Tdddd-slug` identity |
| `declarationId` | Stable id preserved by updates |
| `revision` | Integer `1` on creation; previous revision + 1 on update |
| `sources` | Nonempty array of the exact selected source snapshots |
| `declarations` | Explicit validation, smoke and release-note entries |
| `receipts` | Referenced session-reported evidence, never authority |

Each source has exactly `name`, `root`, `repository`, `revision`, `dirty`,
`qualification`. `root` is canonical absolute, `repository` is the exact origin
URL/string, `revision` is full Git HEAD, and `dirty` is the actual boolean from
`git status --porcelain --untracked-files=normal`. `qualification` is a required
explanation of included dirty inputs, or JSON null when clean. Dirty status is
**not** a content-equivalence proof: the session remains responsible for exactly
which dirty inputs were tested. No stale-head relabeling or equivalence engine is
provided. Validation requires an inspectable selected source worktree.

Each declaration has exactly:

- `id`, `source` (source name), `kind`: `validation`, `smoke`, or `release-notes`.
- `applicability`: `required` or `not-applicable`.
- `requirementRef`: confined task-relative existing document reference, optionally
  with a fragment, e.g. `checklist.md#goal`. The file is checked; the session owns
  requirement/anchor meaning. No Markdown or explanation classifier is used.
- `rationale`: applicability/coverage explanation; never parsed as a result.
- `result`: `passed`, `failed`, `incomplete`, `unknown`, `skipped`, `not-applicable`.
- `role`: `final` or `diagnostic`.
- `description`: validation command/check purpose, smoke scenario, or fragment purpose.
  This string is never executed. For visual smoke it must match the receipt scenario.
- `receipts`: distinct receipt ids; passed/failed required entries need at least one.
- `smokeKind`: `visual` or `nonvisual` for smoke; JSON null otherwise.

Every selected source needs all three categories, including explicit
not-applicable entries where justified. Not-applicable requires the matching result,
rationale and requirement reference, with an empty receipt list; it is not a pass
or authorized waiver. Skipped required work remains unresolved: this version has
no exception/authority protocol. Diagnostic-only categories cannot substitute for
final evidence. Passed plus failed outcomes in the same source/category, or mixed
not-applicable/applicable outcomes, refuse as contradictions. A release-only pass
cannot supply smoke or validation. These checks validate the declaration's internal
consistency, **not the correctness of a session's applicability judgment**.

Each receipt has exactly:

| Field | Meaning |
| --- | --- |
| `id` | Unique receipt id; every receipt must be referenced |
| `task`, `source`, `revision` | Exact owning task and selected source snapshot |
| `observedAt` | ISO-8601 with timezone, not in the future |
| `producer` | `{ "kind": "session-report", "id": "<producer session/report identity>" }` |
| `reference` | `{ "root": "task|scratch|source", "path": "relative/file", "sha256": "<64 lowercase hex>" }` |
| `summary` | Durable interpretation of actual evidence; no secrets/raw log dump |
| `localSmoke` | Complete existing `Local smoke evidence` object for visual receipts; otherwise JSON null |

Receipt roots are the owning task, its canonical `tmp/Edddd/Tdddd/`, or the
selected source for that receipt. URL references, absolute/traversal paths, symlink
components, nonregular files, empty files and files above 16 MiB refuse. Reading
uses pinned no-follow directory/file descriptors. Textual receipts must be nonempty
UTF-8, without NUL. Source Markdown references supply release fragments; nonvisual
smoke needs textual proof and a durable summary, not an image path. References and
commands are data, never execution instructions.

Visual receipts reuse [local smoke evidence](pivan-harness-cli.md#gui-prompt-helper-commands):
recorded capture/inspection must pass with actual analysis, matching scenario,
source revision/dirty state, canonical screenshot path, bytes and SHA-256. Inspection
must precede the receipt observation. At recording, actual supported raster bytes
must exist and match. This does not independently prove the model inspected them.
The public writer accepts **only session-report provenance**; relabeling a supplied
report as helper-observed is rejected.

## Recorder observations, expiration and update safety

The writer adds `recordedAt` and `observations` (input must not supply them).
`observations` is keyed by receipt id. Each entry contains exactly:

```json
{
  "producer": "terminal-evidence/1",
  "sha256": "<observed file hash>",
  "bytes": 123,
  "verifiedAt": "<same timestamp as recordedAt>"
}
```

These are helper observations of **file bytes only**, not semantic test results or
helper authorship of the receipt. Ordinary local files are not signed attestations;
hand editing cannot manufacture trusted provider facts or authority. Read-only
validation verifies retained observation structure/binding and current source, not
arbitrary log semantics. It does not require expired logs/screenshots to remain on
disk. Durable summary, hash and inspection survive intentional scratch retention.
A new record/update must observe actual receipt files again; it cannot mint fresh
observations for expired artifacts. Changing sessions alone invalidates nothing.

`record` accepts candidate JSON only under this task or its canonical scratch,
using a workspace-relative `--input`. For creation use `--expect absent`. For an
update, use the current file hash printed by the preceding record/validate, keep
`declarationId`, and increment `revision`. The exact hash catches stale bytes even
if someone edited the record without changing its revision. Malformed existing
records cannot be overwritten through this writer.

Normal workspace resource admission protects against cooperating retention.
Participating declaration writers serialize on the task directory inode. The full
candidate, existing record, receipt bytes and compare-and-swap token are checked
before resource-generation invalidation or atomic replacement. Refusals preserve
all existing task/Kanban/index/generation bytes. Successful writes affect only this
draft and normal retention-generation metadata. Arbitrary nonparticipating external
writers are not made safe by advisory locking; this is not a capability sandbox.

## Results and diagnostics

Commands print one JSON report. Capability output is the object above. Operation
reports include `status`, `readiness: false`, and `diagnostics`; successful records
and valid/unresolved validation also include `mode: draft`, file `sha256` and the
provenance explanation.

- `record`: exit 0 / `recorded` means a structurally supported report was persisted,
  including failed/unknown/skipped reports; `diagnostics` retains unresolved facts.
- `validate`: exit 0 / `valid` means internally consistent, final declarations with
  passed or explicit non-applicable outcomes. **Not lifecycle readiness/approval.**
- `validate`: exit 2 / `unresolved` for reported failed/incomplete/unknown/skipped or
  diagnostic-only evidence. Missing/empty input never succeeds.
- Either: exit 1 / `invalid` for unsupported representation, identity, source,
  receipt, contradiction, conflict or access failure. Each diagnostic contains
  deterministic `category`, affected `field`, and corrective `nextAction`.
- Dispatcher/task-id admission and argparse errors retain their ordinary CLI
  diagnostics; they can refuse before the JSON-producing command is entered.

## Fixtures and downstream handoff

The executable fixture in
[`test_terminal_evidence.py`](../tools/pivan-harness/tests/agent/test_terminal_evidence.py)
builds actual Git/source, text/visual receipts and the full accepted v1 payload.
`test_real_cli_record_validate_and_refusals` exercises both source and copied
packages. `test_legacy_verifier_ignores_draft_presence_and_damage` pins unchanged
legacy behavior. These fixtures are the runnable wire examples for later batches.

Principal accepted/rejected examples:

| Candidate/update | Result |
| --- | --- |
| Complete bound final textual declarations | Recorded; validate valid, readiness false |
| Inspected matching local screenshot, later expired | Recorded; retained record validates without image |
| Explicit release-note non-applicability | Valid, not a release-note pass |
| Required unknown/failed/skipped or diagnostic-only | Record retained; validate unresolved |
| Quoted failure/prohibition in rationale with unchanged explicit result | Same outcome; no prose inference |
| Foreign task/root/origin/HEAD or unqualified dirty inputs | Source/identity/schema refusal |
| Claimed helper producer, input observations, missing proof | Provenance/schema/receipt refusal |
| Pass plus unresolved failed entry, release-only success | Contradiction/missing-category refusal |
| Visual path without inspection, nonvisual screenshot receipt | Visual/receipt refusal |
| Symlink/traversal/URL, oversized/nonregular/missing receipt | Confined access/path/receipt refusal |
| Stale expected hash, wrong revision/id, simultaneous writer | Conflict refusal; existing bytes retained |
| Unsupported version/active mode/damaged existing draft | Refusal; no fallback or activation |

T1205 supplies operational gate facts/authority references. T1206 supplies opt-in
readiness consumers. T1207 supplies future-task producer/default adoption. None is
implemented or implicitly activated by v1 draft recording. Mixed-runtime activation
and installation remain separately authorized work.
