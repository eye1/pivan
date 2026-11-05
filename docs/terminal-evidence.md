# Optional terminal evidence reports (v1)

## Attributed completion (T1229)

Completion belongs to the operator or authorized session, not this reporting protocol.
`task-finalize --capabilities` reports the supported operation;
`task-finalize <task> --close-authorized [--judgment <explanation>]` records attribution
without interpreting evidence, checkbox completeness, PR state or rationale wording.
Absent, expired or malformed optional reports/selectors do not veto completion.
Original failed/open/unknown observations, unchecked work, pending next actions and
actual worker outcomes survive. The session must explain accepted unfinished delivery;
Done is neither a passing-test certificate nor a merged-PR claim.

This describes **runtime capability**, not permission for an agent to self-accept
unfinished delivery. [Agent completion policy](../src-tauri/harness-skills/.agents/skills/rh-task/SKILL.md#delivery-before-agent-completion)
requires current confirmation that every agreed delivery PR merged and remaining
agreed work is complete, unless the operator explicitly accepts this particular
unfinished delivery. Record that genuine decision/source and obligations; autonomy,
Start, actor attribution, structural inspection and pending-only handoff do not
supply it. A session may end while its task stays unfinished. No PR-state admission,
rationale parser, report requirement or automatic post-merge closer is added.
Legitimate no-PR tasks gain no PR requirement; ordinary merge need not wait for
post-merge main CI, installation or release. Independent task-specific gates remain.

`kanban-terminal-state` is now read-only structural inspection, not admission. Its
legacy `RESULT: close-eligible` spelling means supported saved representation only.
The finalizer does not call it. Frontend handoff records no longer classify prose or
require PR sentences/selectors. Unattended merging is retired. Bounded foreground CI observation and checked
foreground merge do not assess terminal reports; head/check/protection gates remain.

Finalization records one actual closure instant and identity in checklist metadata
(`Closed at` / `Closure ID`) alongside status, including non-Kanban completion.
Repeated close/tail recovery preserves this fact; genuine reopen/reclose replaces it.
Kanban projects the same instant, so asynchronous persistence cannot create a second
closure clock. Legacy already-terminal completion never stamps a fabricated current
date; [explicit evidence-backed resolution](task-scratch.md#scratch-closure-diagnostics-and-explicit-legacy-resolution)
is separate and inspection remains read-only.

Finalization serializes cooperating writers, checks canonical identity and snapshots,
and atomically replaces each owned file. It is not a multi-file transaction:
`finalized-partial` (exit 2) means lifecycle persisted with a named pending/refused tail;
inspect/reconcile that effect rather than undoing completion or repeating successful actions.
For an already-Done task, these refusals retain the prior accepted lifecycle; they
never mean that earlier completion was rolled back. Output distinguishes
`Lifecycle preexisting`, `Lifecycle written this invocation`, completed tails and
the pending/refused tail. Original checklist attribution/judgment and current-lifecycle
close identity survive tail-only recovery, including recovery by a different caller.

After inspecting current target/ownership/Stop/Pause and resolving the named refusal,
use the existing authorized operation for the exact task:

```bash
pivan-harness task-finalize /absolute/workspace/epics/E000N-epic/TNNNN-task --close-authorized
```

This reconciles missing Kanban/summary/lock/native tails; it does not rerun task work,
merge, Start or fabricate an absent/foreign native channel. Completed native publications
remain immutable idempotent no-ops with current binding checks. A stale/foreign channel
still refuses its own tail after lifecycle persistence. No live historical reconciliation
or installed adoption follows from source delivery.

First-close pre-write target/representation/foreign-lock failures persist no new lifecycle.
The same is true of current-task content durability refusals: uncommitted or
ignored/untracked recursive `content/`, or unknown/unsafe local Git inspection,
blocks canonical close before effects. Explicit [task-content commit](pivan-harness-cli.md#explicit-local-task-content-commits)
persists only that task's content locally; close never commits/pushes and unrelated
tickets' dirt or unpushed commits do not block clean content. This is a narrow
local durability rule, not report/evidence/worker/PR certification; lifecycle
authority and independent action controls retain their meaning.
New close attempts (including dry-run) also run [bounded warning-first scratch hygiene](task-scratch.md#warning-first-pre-close-hygiene) once before persistence. Only positive substantial generated misplacement without justified recovery refuses; warnings/unknowns never become a generic completion certificate or veto. Optional invocation-scoped exact-tree recovery declarations write nothing. Already-Done tails and explicit legacy closure resolution skip the diagnostic, preserving accepted lifecycle and clocks. No retention, hold-clearing or cleanup effect follows.
`--dry-run` has no lifecycle, enrollment or acknowledgment effects.
Acknowledgment metadata readers accept bounded task histories up to 1,048,576 encoded
bytes, without widening original context/binding budgets or changing lifecycle order.
Actual overflow, conflicting immutable publication and foreign/paused/stopped bindings
still refuse the tail; persisted lifecycle remains truthful `finalized-partial`.
[Record budgets](task-successors.md#encoded-record-budgets) require matching source
app/runtime adoption, not live acknowledgment replay or installed-byte patching.
Successor acknowledgment still needs its native channel and existing approved edge;
launch waits for real native settlement and independent authorization. Resource retention
separately checks lifecycle/age, exact target and applicable ownership. Scheduled
scratch/worktree disposal ignores activity and dirty contents; manual/legacy
protections remain independent. Done grants no deletion.

| Participants                                     | Supported behavior                                              |
| ------------------------------------------------ | --------------------------------------------------------------- |
| Matching S1 source app + runtime + owned prompts | Attributed completion; independent observations/action controls |
| Old app/runtime or mixed completion consumers    | May recertify or overwrite outcomes; unsupported for S1 claims  |
| Optional v1 report tooling                       | Existing record/validate/assess wire contract, diagnostics only |

No task/report migration, installation, release or historical rewrite is performed.
Ordinary new tasks publish no report or selector. Matching current app/runtime
participants use the existing operation-specific identity, publication, Start and
app-operation protocols, not report adequacy. Source tests do not prove installed
adoption. Roll back app/runtime/guidance together only after reviewing
already-authored completion state. Prefer forward-fix if old readers would reinterpret
it; never manufacture passing certificates or delete adverse evidence for rollback.

The remaining sections document the retained **optional reporting API**, including its
historical selector/capability names. They do not restore any lifecycle admission edge.

`pivan-harness terminal-evidence record|validate` handles explicitly requested
optional reports, without changing mode or granting authority. It does **not** run
tests, interpret explanation text, change Kanban, clear failures, grant consent,
merge or close. No ordinary task needs record/validate/assess or selector activation.
Historical selectors remain inspectable through the retained
[optional compatibility utility](#structured-consumer-admission-t1206), never a
legacy versus structured choice of operation authority.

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
  "readiness": false,
  "extensions": ["gate-facts/1"],
  "consumerCapability": {
    "protocol": "pivan-terminal-readiness",
    "version": 1,
    "consumers": ["terminal-verifier/1", "task-finalizer/1", "delegated-merge/1", "app-handoff/1"]
  }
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

The input has these fields (all required), plus optional `operational` as specified
under [Operational facts and references](#operational-facts-and-references-gate-facts1):

| Field           | Meaning                                                                                   |
| --------------- | ----------------------------------------------------------------------------------------- |
| `schemaVersion` | Integer `1`                                                                               |
| `mode`          | Exactly `draft`; `active` is unsupported                                                  |
| `workspace`     | Canonical absolute selected workspace root                                                |
| `task`          | Full workspace-relative `epics/Edddd-slug/Tdddd-slug` identity                            |
| `declarationId` | Stable id preserved by updates                                                            |
| `revision`      | Integer `1` on creation; previous revision + 1 on update                                  |
| `sources`       | Exact selected source snapshots; empty only while source/applicability remains unresolved |
| `declarations`  | Explicit validation, smoke and release-note entries                                       |
| `receipts`      | Referenced session-reported evidence, never authority                                     |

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

Historical creation seeds can contain empty sources/declarations/receipts and
operational lists. Those reports remain **unresolved**, never passes; optional
`validate` and `assess` can diagnose them without `--source`. Current creation
writes no seed. If explicitly recording a new optional report, use `--expect absent`;
updates retain declarationId/history, increment revision and use the current hash.

Every selected source needs all three categories, including explicit
not-applicable entries where justified. Not-applicable requires the matching result,
rationale and requirement reference, with an empty receipt list; it is not a pass
or authorized waiver. Skipped required work remains unresolved. The optional
operational extension can validate an existing scoped omission reference, never
turn omitted work into a pass. Diagnostic-only categories cannot substitute for
final evidence. Passed plus failed outcomes in the same source/category, or mixed
not-applicable/applicable outcomes, refuse as contradictions. A release-only pass
cannot supply smoke or validation. These checks validate the declaration's internal
consistency, **not the correctness of a session's applicability judgment**.

Each receipt has exactly:

| Field                        | Meaning                                                                                        |
| ---------------------------- | ---------------------------------------------------------------------------------------------- |
| `id`                         | Unique receipt id; every receipt must be referenced                                            |
| `task`, `source`, `revision` | Exact owning task and selected source snapshot                                                 |
| `observedAt`                 | ISO-8601 with timezone, not in the future                                                      |
| `producer`                   | `{ "kind": "session-report", "id": "<producer session/report identity>" }`                     |
| `reference`                  | `{ "root": "task\|scratch\|source", "path": "relative/file", "sha256": "<64 lowercase hex>" }` |
| `summary`                    | Durable interpretation of actual evidence; no secrets/raw log dump                             |
| `localSmoke`                 | Complete existing `Local smoke evidence` object for visual receipts; otherwise JSON null       |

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

| Candidate/update                                                       | Result                                            |
| ---------------------------------------------------------------------- | ------------------------------------------------- |
| Complete bound final textual declarations                              | Recorded; validate valid, readiness false         |
| Inspected matching local screenshot, later expired                     | Recorded; retained record validates without image |
| Explicit release-note non-applicability                                | Valid, not a release-note pass                    |
| Required unknown/failed/skipped or diagnostic-only                     | Record retained; validate unresolved              |
| Quoted failure/prohibition in rationale with unchanged explicit result | Same outcome; no prose inference                  |
| Foreign task/root/origin/HEAD or unqualified dirty inputs              | Source/identity/schema refusal                    |
| Claimed helper producer, input observations, missing proof             | Provenance/schema/receipt refusal                 |
| Pass plus unresolved failed entry, release-only success                | Contradiction/missing-category refusal            |
| Visual path without inspection, nonvisual screenshot receipt           | Visual/receipt refusal                            |
| Symlink/traversal/URL, oversized/nonregular/missing receipt            | Confined access/path/receipt refusal              |
| Stale expected hash, wrong revision/id, simultaneous writer            | Conflict refusal; existing bytes retained         |
| Unsupported version/active mode/damaged existing draft                 | Refusal; no fallback or activation                |

T1205 adds the optional draft extension below. T1206 supplies explicit opt-in
consumers; T1207 initializes compatible future tasks as described below. Draft
recording alone never selects mode. Installation and live-task adoption remain
separately authorized work.

## Operational facts and references (gate-facts/1)

The same `record`/`validate` commands accept an optional `operational` envelope
member with **exactly** `version` (integer `1`), `facts`, `authorities`,
`pullRequests`, and `hosted`. These are bounded arrays (at most 128 entries), not
another record, authority database or journal. Capabilities advertise `gate-facts/1`.
Old v1 drafts without it retain their previous semantics; old strict readers reject
this additional member. No live task is upgraded automatically. Absence is not a
claim of no operational failures. Existing lifecycle readers still ignore drafts.

Minimal no-facts fixture extension (each selected source needs PR applicability):

```json
{
  "version": 1,
  "facts": [],
  "authorities": [],
  "pullRequests": [
    {
      "source": "repo",
      "applicability": "not-applicable",
      "reason": "Disposable fixture; no source delivery",
      "references": []
    }
  ],
  "hosted": []
}
```

When Kanban exists, the extension requires schema-valid canonical `kanban.json`,
read through the existing validator without local-check relaxation. Non-Kanban
scope supports explicit no-PR applicability and no hosted references only; it does
not create Kanban or a provider owner. Recording changes neither it
nor any grant, provider, scheduler, lane or lifecycle state. The session must
truthfully declare genuine runtime/failure/gate facts; explanatory failure words,
hypotheticals and policy prohibitions are not scanned. An empty fact list or a
passing declaration **cannot clear canonical controls**.

### Exact adverse fact and resolution contract

Each fact has exactly `id`, `kind`, `source`, `requirementRef`, `reason`, `receipt`,
`disposition`, `resolution`. IDs/source/requirement paths follow the base protocol.
`receipt` names an existing same-task/source **textual session-report** receipt of
the original adverse result. `reason` is explanation only. `disposition` is
`unknown`, `unresolved`, or `resolved`. Unknown/unresolved require null resolution
and produce unresolved diagnostics, even alongside a passing declaration.

| Kind                                                | Meaning / canonical precedence                                                      | Session resolution                                          |
| --------------------------------------------------- | ----------------------------------------------------------------------------------- | ----------------------------------------------------------- |
| `local-validation`                                  | Actual local check/build/required-artifact failure; final success does not erase it | Later exact-requirement final validation receipt            |
| `smoke`                                             | Actual required smoke failure, not a scenario called “error”                        | Later exact-requirement final smoke receipt, never omission |
| `runtime`                                           | Actual execution error, not a quoted log label                                      | Later exact-requirement final validation receipt            |
| `protected-action-incident`                         | A performed prohibited operation, not a prohibition sentence                        | Unavailable; remains an independent gate                    |
| `credentials`, `network`                            | Unresolved execution access/environment gate                                        | Unavailable; owning mechanism must resolve                  |
| `session`, `ownership`, `question`                  | Unresolved session/admission or operator question                                   | Unavailable; no new session/answer authority                |
| `human`, `scope`, `protection`, `deploy`, `release` | Explicit unresolved operational/human/safety gate                                   | Unavailable; existing owner/policy remains binding          |

Resolved failure facts retain their original fields and receipt. `resolution` has
exactly `fact` (this fact ID), `declaration`, `receipt`. The referenced declaration
must be required, final, passed, same source and **exact same requirementRef**;
kind is `smoke` for smoke facts, `validation` otherwise. Its receipt must belong to
that declaration, match the current source revision and have a strictly later
observation timestamp than the original. This checks the reported relationship,
not semantic truth of arbitrary test output. The session remains responsible for
whether the later check really proves repair. A release-only/diagnostic/unrelated
pass, same-time receipt, omission or broad authority cannot resolve a fact.

Original adverse receipts may retain an earlier full revision; they cannot supply
current positive declarations. Updates must retain each original fact (all fields
except disposition/resolution) and original receipt exactly. Removing the extension,
rewriting history, changing an adverse source's root/repository identity, or saying
“no other failures” refuses. New receipt observations
still require actual bytes when recording; retained read-only validation tolerates
expired receipt artifacts as in the base contract. This is a bounded record of
original facts and current resolutions, not a global append-only event log.

With the extension, every `failed` declaration must have a corresponding fact with
matching source/requirement and one of its original receipts (`smoke` for smoke,
`local-validation` otherwise). Explicitly adding this extension to an old draft
must likewise retain any old failed declaration's original proof as an adverse
fact. Legacy records are never silently converted.

### Scoped authority references, not approvals

Each authority has exactly `id`, `kind`, `task`, `declaration`, `requirementRef`,
`source`, `quote`, `grant`, `established`, `producer`, `reason`:

- Only `kind: smoke-omission` is supported. `task` is this full canonical task
  identity; `declaration` identifies one distinct required/final/**skipped** smoke
  entry; `requirementRef` must exactly match it. One grant per declaration.
- `source` is exactly `{ "path": "plan.md", "sha256": "<current file hash>" }`.
  The canonical same-task non-symlink plan must still exist with unchanged bytes.
- `quote` must equal the instruction recognized by the **existing** finite
  [canonical-plan smoke-omission owner](../tools/pivan-harness/runtime/agent/rh-kanban-terminal-state.py).
  No new language classifier is added. This is a compatibility reference to
  already recorded consent, not a mechanism to create it. Foreign, conditional,
  ambiguous, hypothetical, absent or revoked/unrecognized provenance refuses.
- `grant: unconditional`, `established: true`, and a nonempty reason are required.
  Those assertions alone do not establish provenance. `producer` is exactly
  `{ "kind": "session-report", "id": "<report identity>" }`; native/provider
  authenticated approval claims refuse.
- Validation reports `authorized-omission` **and retains skipped**, so exit 2
  remains truthful for the draft. It does not clear failed smoke/runtime/local
  facts, hosted failures, selected human gates, Stop/Pause, open PRs or any other
  independent restriction. A pointer to a plan/PR alone is never consent.

`hosted-ci-exception` and all other authority kinds explicitly return
`authority-unavailable`. The existing legacy hosted approval predicate has no
machine-checkable scoped grant source; treating an arbitrary quote as one would
manufacture authority. This optional utility adds no authority service or operation
admission. Unsupported report provenance refuses only its invocation; it cannot
require a legacy fallback or prevent compatible lifecycle, Start or diagnosis. Ordinary canonical asynchronous CI ownership
remains available to its existing consumers independently of exceptions.

Stale references fail read-only validation. An explicit CAS update may refresh or
remove a revoked authority/reference after reassessment: the old record is checked
for retained structure/provenance, the candidate against current owners. Removing
a grant never removes an adverse fact or makes skipped evidence passing.

### PR/hosted references and authoritative-owner matrix

Each `pullRequests` item has exactly `source`, `applicability`, `reason`,
`references`. Applicability is `required` or `not-applicable`, once per selected
source. Not-applicable requires empty references **and no canonical PRs** for that
source. Required references include every canonical PR, each exactly
`{ "number": 12, "sha256": "<canonical PR object hash>" }`. Distinct positive
numbers, matching canonical repository and recognized GitHub origin are required;
no declaration owns merge/review/protection/check results.

Each `hosted` item has exactly `id`, `source`, `requestId`, `sha256`. It references
one current `remoteCi.activeRequests` object, with matching deterministic owner ID,
full task identity, repository and current required SHA. Workflow/check identity is
bound by both the canonical request ID and object hash. Required-coverage policy
stays in canonical stopConditions/guardrails, not a new green boolean. An unrelated,
foreign, stale or modified enrollment refuses. References are not remote success.

Object hashes use SHA-256 of UTF-8 JSON rendered with sorted keys, no separator
whitespace, and unescaped Unicode (`object_digest` in the implementation). Supported
origin spellings are HTTPS with/without `.git`, `git@github.com:owner/name.git`, and
`ssh://git@github.com/owner/name.git`. Other identities are unavailable, not guessed.

| Existing owner                                    | Draft behavior / precedence                                                                                      |
| ------------------------------------------------- | ---------------------------------------------------------------------------------------------------------------- |
| Scheduler failed/blocked/needs-operator/cancelled | Unresolved regardless of passing declarations; no scheduler rewrite                                              |
| Scheduler Stop/Pause and selected HITL            | Always unresolved; no session resolution/authority substitute                                                    |
| Guardrail not passed/not-required/skipped         | Unresolved; malformed canonical shape refuses                                                                    |
| Nonempty stopConditions/forbiddenActions          | Binding policy, conservatively unresolved; no new policy language classifier                                     |
| Canonical PR records                              | Current identity/hash required; `owner-evaluation-required` regardless of copied state text                      |
| Remote active requests/run history                | Retained independent `owner-evaluation-required`, including red/pending; no new CI coverage/reconciliation owner |
| Original declared adverse fact                    | Remains unresolved unless the narrow fact-specific resolution succeeds; canonical gates still win                |
| Scoped omission report                            | Only omitted requirement represented; remains skipped; never gate mutation or consent                            |
| Unknown kind/protocol/authority                   | Invalid/unavailable, never permissive or prose fallback                                                          |

All provider/check/CI-only reconciliation decisions stay with existing owners.
This conservative draft diagnostic matrix is **not** a second lifecycle evaluator.
The session interprets those observations; no lifecycle, Start or merge caller
combines this optional assessment into admission. `validate` exit 0/2 or a hash
is neither permission nor independent test proof.

Executable accepted/refused extension and public CLI fixtures are in
[`test_terminal_gate_facts.py`](../tools/pivan-harness/tests/agent/test_terminal_gate_facts.py).
Unselected legacy consumers remain unchanged. Source validation does not prove
installed capability; release/install/adoption remains separately authorized.

## Structured consumer admission (T1206)

This retained **optional utility** uses `mode: draft` and the historical selector
`<task>/terminal-readiness.json`. Absence means no optional selection, not legacy
operation authority. A damaged/unknown/foreign selector or missing/damaged report
refuses only that utility; supported ordinary operations neither consume it nor
fall back to prose classification.
Only optional report assessment uses `terminal_readiness.assess` for declarations,
finite facts and receipts/source diagnostics. Since T1229 the finalizer, terminal
inspector, delegated merge and frontend handoff do not consume it for admission.

If explicitly invoking historical `activate`/`adopt`, its retained wire validation
requires a complete bound envelope including gate-facts/1 and the exact optional
report capability. The legacy consumer names are format labels, not live operation
consumers or an app-launch handshake. Do not use source capability output to claim an
older installed app has been upgraded. Older consumers ignore selectors; mixed-runtime
operation on selected tasks is unsupported. Select the compatible source runtime only
for disposable contributor fixtures, or obtain a separately authorized installation
before adopting a real task. The capability file is a caller-supplied compatibility
report, not authentication, semantic proof or approval.

```bash
pivan-harness --workspace "$WORKSPACE" terminal-evidence capabilities > "$CAPABILITIES"
# Validate first; use its exact evidence-file sha256 for the CAS.
pivan-harness --workspace "$WORKSPACE" terminal-evidence validate "$TASK" --source "pivan=$SOURCE"
pivan-harness --workspace "$WORKSPACE" terminal-evidence activate "$TASK" \
  --source "pivan=$SOURCE" --expect "$EVIDENCE_SHA256" \
  --capabilities tmp/E0005/T1206/capabilities.json
pivan-harness --workspace "$WORKSPACE" terminal-evidence assess "$TASK" --source "pivan=$SOURCE"
```

`--capabilities` is a confined workspace-relative JSON file containing the public
`consumerCapability` above. Activation writes only the selector and normal retention
metadata after complete admission/CAS checks. It does not change the draft, saved
Kanban/authority/lifecycle, execute checks, merge or close. Already-selected or malformed
selectors are not overwritten; no automatic existing-task adoption/reversal exists. The original
unselected mode is legacy; independent adverse reports survive selection. Reversal or
runtime rollback needs explicit owner review and must retain adverse records and gates,
not delete evidence to make a legacy path pass. Explicit `adopt` below reuses this same
activation implementation.

The selector has exactly `protocol`, integer `version`, `consumers` (the exact ordered
list above), `mode: structured`, canonical `workspace`, and workspace-relative `task`.
Unknown consumers/versions refuse. Successful activation returns `status: activated`
and `readiness: false`. Read-only `assess` exits 0/2 for sufficient/unresolved **local
structured evidence**, reports `evidenceSufficient`, deterministic diagnostics and
skipped omission IDs, always `readiness: false` and `authority: false`. Representation,
capability and access refusals retain exit 1. Provider checks and operation gates are
not established by this local assessment report.

`kanban-terminal-state` retains strict/soft exit and RESULT spellings for structural
inspection only. It does not acquire provider metadata or assess reports. Finalization
checks supported mutation shape and writer ownership, never synthesizes worker success,
and leaves non-Kanban tasks without Kanban. Optional `--pr-json` on finalization serves
only the separate base-CI enrollment tail after completion. A failure there is a partial
tail, not failed completion. Delegated merge keeps its own saved authority, required
checks, head match and operation lock; lifecycle completion grants none of them.

Custom `allowedActions`/`forbiddenActions` and non-hosted `stopConditions` have no safely
supported finite mapping and refuse activation/assessment as `unsupported-policy`;
existing hosted-CI tokens retain their owner. Selected HITL, Stop/Pause, unresolved
guardrails and scheduler gates remain independent. No hosted exception authority is
invented; gate-facts/1's unavailable case remains a refusal. Ordinary explanation text
in checklist/trace/outcome/PR body, or receipt analysis/rationale, is not scanned for
success, failure, screenshot kind or authority. Genuine adverse results must be reported
explicitly and cannot be erased by a later arbitrary pass.

Frontend `buildKanbanSchedulerFiles` never uses prose or `terminalReadinessContent`
as handoff authority. Its retained optional input is compatibility-only. Worker outcomes
remain worker facts, and updates preserve completed lifecycle unless an explicit new
implementation starts. Canonical Done/Complete mutation remains finalizer-owned;
no new terminal UI action or launch authority is introduced.

Executable shared consumer/adverse/provider/authority/byte-preservation and real strict/
soft CLI fixtures: `test_terminal_readiness.py`. Typed codec parity: `kanbanScheduler.test.ts`.
The compatible disposable real-app smoke is `scripts/smoke_simple_kanban.py --structured`
(with its normal scratch/instance/port flags); only provider transport is substituted,
source public activation/assessment and authorized finalization are real. It certifies
neither installed adoption nor live GitHub provider outcomes.

## Future-task defaults and explicit adoption (T1207)

T1233 retires T1207's certification defaults. `create-task-stub` publishes only
plan/checklist/trace and existing generated summaries. It creates no evidence seed,
selector, Kanban, scheduler, worker, approval, merge or cleanup authority. GUI
planning-cost writes may later initialize ordinary Intake metadata independently.
Reservation/publication recovery and immutable receipt identity are unchanged.
Public command and compatibility `run agent/rh-create-task-stub.py` routes share
this behavior, with or without guided cost metadata.

### Supported participant admission

The obsolete `terminal-evidence-protocol.json`, initializer and global Pi
preparation/Resume evidence handshake are removed. Optional report validity is not
a CLI/app startup prerequisite. Actual operation compatibility stays with existing
identity/publication/Start/app-operation owners; unknown mutating formats refuse
that operation, not unrelated read-only diagnosis.

| Participants                                                      | Behavior / limitation                                                                                                     |
| ----------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------- |
| Current app + runtime + owned guidance                            | Creation/work/attributed completion without report artifacts; existing target, worker, control and provider checks remain |
| Current report utility + absent/present/damaged historical record | Explicit record/inspect may validate/refuse its own input; ordinary operations preserve bytes and remain independent      |
| Old or mixed mandatory-evidence participants                      | Unsupported for this contract; may refuse startup/new artifact-free tasks or reimpose certification                       |

No automatic selector/report conversion, deletion or restoration occurs. Old
mandatory consumers cannot be made compatible by manufacturing certificates.
Roll back affected app/runtime/guidance together only after reviewing live state,
queued controls and retained observations; prefer a compatible reader/forward-fix.
Source/dev/package evidence is not installed adoption. Release/install/restart
and historical-task adoption require separate authority.

### One-task adoption

For an explicitly selected existing task only, record and validate complete declarations,
then invoke the shared admission operation with the actual selected consumer report:

```bash
pivan-harness --workspace "$WORKSPACE" terminal-evidence adopt "$TASK" \
  --source "pivan=$SOURCE" --expect "$EVIDENCE_SHA256" \
  --capabilities tmp/E0005/T1207/capabilities.json
```

`adopt` uses `activate`, not another migrator. It reports `adopted`, `unchanged` or
`refused`, with the same task-bound selector or actionable diagnostics; readiness and
authority remain false. Already-selected complete compatible inputs return unchanged
without writing. Missing/incomplete declarations, unsupported controls/capabilities,
malformed selectors and stale evidence hashes refuse. Canonical Kanban bytes are
rechecked before selection so an intervening cost/owner/gate write is preserved and
causes refusal, not a lost update. Normal advisory writer limits still apply.
Neither reads, Resume, scans, planning-cost updates nor an app update adopts old tasks.

Public creation/completion and absent/present/damaged/unknown record fixtures:
`test_certification_retirement.py`; optional adoption CAS: `test_terminal_defaults.py`;
publication recovery: `test_rh_create_task_stub.py`. Real source-app receipt smoke
checks no certification artifacts through planning cost, artifact updates and Resume,
with null scheduler/owner; disposable Kanban smoke checks attributed completion and
adverse historical byte preservation. Only Pi/provider transport is synthetic,
never the operator workspace/app.
