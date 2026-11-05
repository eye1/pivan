# Delegated GUI task creation (T1443)

Non-Create GUI sessions delegate authorized new tickets to an attendable background
**guided Create** session. Successful startup is quiet and the caller remains
selected; attend clarification by selecting the creator in **Sidebar → AI Sessions**.
This launches a creator, not a finalized ticket or worker.
Dedicated Create keeps the normal questionnaires, packet/specification, publication
receipts, naming/association, verification and optional implementation handoff.

## Public helper

```bash
pivan-harness task-create-session --input /absolute/scratch/idea.json
# Reconcile the exact submitted input/identity; do not choose a new ID after unknown:
pivan-harness task-create-session --input /absolute/scratch/idea.json --request-id 0123456789abcdef0123456789abcdef
# --input - reads bounded UTF-8 JSON from stdin.
```

Write rough-idea text as JSON data using a file-writing tool, not shell interpolation.
The helper publishes no task packet and accepts no workspace/caller identity flags.
It requires a compatible live native GUI channel. Help is available without one.

Serialize strings (including newlines, quotes and backslashes) with a JSON serializer,
for example Python `json.dumps`, and validate the file before submission. Caller JSON
syntax errors identify a safe reason and line/column before any channel access; input
read, UTF-8 encoding, size and field-validation failures have separate local messages.
These failures publish no request in that invocation and never echo input excerpts,
private paths, capabilities or arbitrary exception text. UTF-8 BOM is accepted.
The helper keeps its existing JSON result shape (`status`, `requestId`, `message`):
local diagnostics use `status: rejected` and exit 1, but are **not native launch
rejections**. Native results pass through unchanged; rejected/unavailable exit 1,
other returned statuses exit 0. No native request/outcome fields are added.

```json
{
  "epicId": "E0005",
  "idea": "Describe the intended outcome, constraints and relevant evidence",
  "taskType": "general",
  "autostartImplementation": false
}
```

| Field                      | Contract                                                                                                                                                                              |
| -------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `epicId`                   | Required existing, unambiguous epic in the caller's selected workspace. No new epic creation.                                                                                         |
| `idea`                     | Required nonblank text, preserved as data; at most 24000 UTF-8 bytes.                                                                                                                 |
| `taskType`                 | Omitted → `general`; existing built-in types or a currently discoverable `epic:E0005:preset` ID. Preset guidance is resolved through trusted discovery, never supplied by the caller. |
| `frictionLookbackSessions` | Required for `friction-scan`: 5, 10 or 20.                                                                                                                                            |
| `planningOverrides`        | Optional `{model:{provider,id},thinkingLevel}`; either choice may be omitted/null. Existing capability checks/warnings apply.                                                         |
| `autostartImplementation`  | Omitted → false, **regardless of remembered manual-dialog preference**. True captures existing verified creator-to-worker handoff consent; it grants no bypass of saved gates.        |
| `implementationOverrides`  | Same optional selection shape, independent of planning; rejected unless autostart is explicitly true. No global preference writes.                                                    |

For the permanent **Optimize CI** built-in, supply `"taskType": "optimize-ci"`.
Its selected guidance follows the same persisted request and guided-planning path;
no friction lookback or new request fields are needed. See [task types](epic-task-templates.md).

Unknown fields, malformed types, unsupported types/presets, unavailable/foreign
epics and invalid identifier/size bounds reject before launch. Thinking-only or
unset-model choices retain the normal App Settings/Pi default semantics.

## Correlation, lifetime and recovery

Wire v1 uses `{version:1,id,input}` with a 32-lowercase-hex request ID. Records are
bounded to 32768 encoded bytes; one live origin accepts at most 64 requests. The
helper waits at most 15 seconds and always returns the request ID. A result may
include `creatorSessionId`, the deterministic native launch identity. `started`
means native startup and initial prompt transport completed, **not** model success,
ticket publication, implementation startup or provider authentication.

The native leased live-channel lifetime is reused, not task Start permission.
Separate creator context/request/outcome records and a packaged capability
descriptor isolate this API from task-start/publication schemas. Pure input policy
lives in domain `task_authority/creation.rs`; native observes current workspace and
epic directories, retains immutable attempts, and revalidates the live caller and
unchanged input at actual spawn. Frontend uses the existing guided launcher with
background landing and a workspace-lifetime guard. Attempts stay native imperative
facts; successful startup emits no readiness notification. Rejected or uncertain
launches retain actionable warnings. Legacy typed Open targets remain supported in
transient Redux notifications.

- Same ID + unchanged input reads retained state; changed input under that ID rejects.
  An explicitly new ID can intentionally create another session for the same idea.
- Claim/launch commitment is durable before spawn. Duplicate/reconnected readers do
  not relaunch consumed attempts. `claimed`, `launching`, timeout/`unknown` and
  `uncertain` are not startup confirmation. Inspect the returned exact session and
  retained outcome; never blindly retry with a new ID or republish a ticket.
- Caller close/underlying session switch invalidates future launch authority.
  Workspace replacement rejects stale delivery/follow-ups. An already admitted
  creator is not automatically closed when its advisory caller stops.
- Stale/missing/foreign notification Open targets warn without selecting a guessed
  session or creating a replacement. Publication association remains creator-only.
- Local channel/context diagnostics are distinct from malformed caller JSON. A local
  publication failure (including a conflicting immutable request) may occur **after**
  the request was linked. An outcome read/correlation failure follows publication.
  Neither proves startup or that nothing was submitted: retain the returned request
  ID and unchanged input, inspect/reconcile that exact request and its session, and
  never blindly retry with a fresh ID. Private-record corruption is not an instruction
  to rewrite the input or retained records. No automatic retry is added.
- Missing/old helper or app capability requires a coordinated compatible update or
  manual **New AI Session → Create task** after reconciliation. No HTTP ingestion,
  smoke-bridge fallback, alternate worker API or installed-runtime patching.

## Guidance and authority

App-owned common GUI context applies to ordinary/epic, task worker, harness/CI
repair and both wrench modes. The explicit standard guided-create launch contract,
not channel presence or a name prefix, identifies the dedicated creator exception.
A generic request to create a ticket delegates. An explicit operator instruction to
create directly **in this session** can override this Pivan-authored guidance; record
it and follow canonical formation/verification. This is guidance-only, not a new
filesystem/publication sandbox. Standalone operator CLI behavior is unchanged.

Existing read-only/no-task outcomes, existing-task authority, record-only friction
sweeps and selected-entry approval-before-creation remain binding. Wrench approval
precedes delegation, not merely publication. No request grants release, install,
merge, successor or implementation authority outside existing explicit consent.
Source delivery alone does not install this capability.

## Evidence

Focused producer, native claim/concurrency/lifetime and real guided-thunk/Open tests
protect bounds, default-off and independent choices, duplicate/uncertain handling,
trusted presets and unchanged manual Create. Disposable app smoke uses
`task_create_session_rpc_driver.py --prepare <new-task-scratch-root>` and
`launch_dev_smoke.sh ... --source-harness --rpc-fixture task-create-session`.
Only Pi/provider transport is substituted: the actual helper, native channel,
guided launch, questionnaire UI, canonical publication and verified autostart run
normally against disposable Git/workspace roots. Captures are inspected/local-only;
this proves integration, not live-model compliance or installed adoption.
