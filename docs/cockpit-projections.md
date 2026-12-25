# Cockpit projections and artifact workflows

Cockpit is a read-model/presentation consumer of task and session facts.
It does not own native admission, Pi ingestion, Git transport or task publication.
Pending task activation is rejected (operator-approved) after the originating
session is unregistered or its RPC mapping changes.

## Public contracts and ownership

| Responsibility                      | Source / public consumer contract                                                                                                                                      |
| ----------------------------------- | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Artifact IO ordering and fallback   | `features/cockpit/application/artifactReads.ts`: `createCockpitArtifactReads`, `ArtifactReadCapabilities`                                                              |
| Task activation sequencing          | `features/cockpit/application/taskActivation.ts`: `activateCockpitTask`, `TaskActivationCapabilities`                                                                  |
| Artifact parsing/projection         | `features/cockpit/domain/`: friction, read-only tabs, progress and optional task artifacts; reusable checklist/trace parsing in `shared/documents/`                         |
| Activity/inspection projection      | `features/cockpit/domain/`: activity browser, AI pin/stream projection and General widgets                                                                             |
| Widget analysis and Friction launch | `application/cockpitSessionLaunch.ts` sequences launch; `domain/cockpitLaunchOrigins.ts` owns origin and entry identity; hooks own confirmation and wiring             |
| Debug original lifetime             | `domain/debugHydrationRules.ts` checks eligibility and whether a request is still current; the hook owns Debug’s leases and scope; Session interaction reads originals |
| Redux read adapters                 | `features/cockpit/state/cockpitSelectors.ts` and `cockpitLaunchSelectors.ts`                                                                                           |
| Cockpit presentation                | `features/cockpit/ui/TaskCockpitPane.tsx`; hooks adapt projections and explicit user commands                                                                          |
| Editor reuse                        | Shared `shared/ui/StructuredChecklistPane.tsx` and `StructuredTracePane.tsx`; see [editor documents](editor-documents.md)                                              |
| Shared activity identity            | `shared/aiActivityMessageIdentity.ts`, `piToolIdentity.ts`, `aiSessionContext.ts`; used by event/launch/session/Cockpit consumers, without Redux or UI                 |
| Cross-feature composition           | `store/thunks/harnessThunks.ts`: binds Cockpit capabilities to workspace, editor, native services, shared reducers, receipt delivery, naming and Kanban planning cost  |

The checked feature owner declarations, explicit outside-feature assignments and
named public entrypoint/dependency lists live in `frontend-tooling/frontend-ownership.json`.
Cockpit files derive ownership from their declared feature folder; complete browser
coverage and import graph checks still include every file. There is no new root store, persisted selection,
workflow bus. The root type barrel retains only consumed
compatibility exports; new inward contracts use leaf shared types.

Session interaction owns `AiTraceControl`/`MessageTraceControl`. These components express
an inspection callback, not Cockpit navigation, and do not import Cockpit UI.
Session launch owns legacy task association and inference; Cockpit imports only its
public guided-session predicate. Cockpit's artifact renderers import their own parser
directly; shared document parsers serve other consumers without a compatibility barrel.

The outer header accepts a thin session-control slot. The far-right
Tool-boundary guard checkbox consumes the session-interaction owner, not task
assignment or preferences; it remains available with “No live task.” Status, lane
and progress stay in the existing left title block. No live target means no control.

A live Create session without an assigned task has a **Create request** info button
next to “No live task.” For a [delegated launch](task-create-session.md#public-helper),
it shows the chosen task type and the caller's brief if supplied. **Details** starts
collapsed and reveals the full request as scrollable plain text. Manual Create shows
the task type and rough idea directly, or says no rough idea was given. The popover
uses only the current launch's in-memory intake; it is not restored on Resume or
restart. Once a task is assigned, the existing task information replaces it.

## Operation semantics

Select [artifact reads/activation](#artifact-reads-and-activation),
[Debug originals](#debug-original-disclosure), [activity browsing](#debug-activity-browsing),
[read/size widgets](#read-and-size-widget-projection) or
[targeted analysis](#targeted-widget-analysis), plus
[public ownership](#public-contracts-and-ownership). Disclosure/browser changes read
both Debug contracts; widget analysis also reads the projection it consumes.

## Artifact reads and activation

Artifact capabilities expose only session snapshots, task-path resolution, file reads
and fact publication. Load reads Checklist, Trace, Friction, Plan, Tech Spec and Review concurrently.
A missing checklist becomes empty text; other missing artifacts become null while
retaining their paths. Refresh reads touched paths only, preserving old content on
failure except Tech Spec, Review, epic Trace and Brief, whose failed reads clear the preview.
Empty content is readable, distinct from missing content. No read operation has a
file-write or navigation capability.

Load and refresh share per-session, per-artifact publication tokens. A newer read
supersedes older results only for its touched artifacts; unrelated notifications and
disjoint reads do not discard useful work. Accepted results merge into the latest
cache, never a captured pre-read snapshot. Late completions reject changed task,
RPC mapping or registration, and refreshes reject a result for a changed path.
Absent sessions cannot receive publication. These are frontend publication checks,
not native IO cancellation or an ABA-proof session identity. Watcher notifications
refresh loaded path-matched artifacts in all registered sessions, plus the existing
live-session fallback, without changing selection, tabs or cockpit visibility.

Confirmed task Start explicitly refreshes the canonical workspace summary and the
originating session's checklist artifact after guarded lifecycle persistence.
The existing In progress → Active badge projection consumes those facts; no shadow
status, model edit, navigation or watcher delivery is required. Refresh retains the
same per-artifact/task/RPC/registration stale-result rejection described above.

Activation resolves explicit numeric provenance or the sole registered live session
for watcher-only evidence. Conflicting watcher Kanban context is ignored; explicit
same-session activation may replace launch context. Ambiguous guided watcher evidence
retains authoritative receipts and the existing historical clear behavior. Touched-tab
refresh failure still rejects activation; workspace scan failure retains the captured
workspace fallback. After refresh, origin registration/RPC identity is checked before
clearing/remembering task facts, shell-context update, activation and artifact load.
Shell-context and final artifact effects retain their best-effort error behavior.
Receipt validation, acknowledgement, cost and confirmed naming remain unchanged app
composition, not duplicated native authority.

## Debug original disclosure

AI inspection accepts narrow log/browser/session/pin snapshots. Missing, filtered,
foreign-session and changed-session-path pins remain unavailable; they never silently
select another record. Only Latest follows the live stream. Redux `uiPrefs` keeps the
single pin; hooks do not mirror it. User commands retain their existing UI intent and
transport/error behavior. While Debug is active, the selected compact record's
original (the message, or both the tool Input and Result) opens automatically, with no
expansion click: an existing reference is used directly, or a known durable session
path recovers a matching reference through the Session hydration workflow. Only the
selected record is read; neighbouring records and the session are never prefetched, and
an already-loaded or in-flight original is shared rather than reread. Saved operator
references outside the output tail arrive as compact metadata, never eager original
bodies. Missing, ambiguous, foreign and unsupported originals stay unavailable. A
loading original keeps the retained preview; a failed automatic attempt keeps it, shows
the error and offers an explicit retry, and is never retried by rerendering. Compact Bash previews prefer retained content, with size
metadata secondary; file-path details retain their specialized semantics.

Debug original reads bind the selected compact IDs, RPC connection, durable path,
history generation and request. Browsing away, history replacement, path changes,
unmount and removal reject late publication without navigation. Transient Redux
disclosure leases keep only active originals: leaving Debug releases its own lease,
not an open Session disclosure. Native history replacement invalidates in-flight
reads and replaces obsolete original bodies with the new projection.
Optional byte/timing measurements are not durable reference-matching identity.
Session dock mounting remains stable across Cockpit tab switches.

## Debug activity browsing

Debug's captured-activity browser filters by Assistant, Thinking, Operator messages
and three tool types: Read (`read`), Write/Edit (`write`/`edit`) and Other tools
(everything else, Bash and unknown names included). There is no separate Tool Calls
switch. A call's type comes from its projected name alone (case-insensitive, never its
command, path or output) and is classified once per aggregated call, so input, result,
compact and streaming halves never split. Only Assistant is enabled by default; all
choices are session-local and explicit filter changes reset the single pin to Latest.
At least one filter of any kind stays enabled, even with no matching records. Each
checkbox shows its captured count; counts are independent of filters and describe
captured activity, not the saved-transcript Indicators total. Connection retry diagnostics are plain text under Assistant, with their own
label and no streaming or history disclosure. The header carries only
Previous, Next and Latest, which browse the enabled filtered list. Left and Right do
the same as Previous and Next (Left older, Right newer) while Debug is active, without
wrapping and with the same disabled boundaries; they yield to focused text, select,
contenteditable, arrow-owning ARIA widgets and any modifier chord, and never act while
a dialog is open or outside the Debug pane. Explicit Session tool inspection pins the exact call and enables only
its type, leaving the other filters as chosen. Each selected entry shows its recorded
local date and time (the item's existing timestamp, never render or hydration time), or
"Recorded time unavailable" for a malformed value; this is distinct from tool elapsed
duration.
Operator messages include both initial prompts (manual or dispatcher) and follow-up
user input, with frontend ingestion identities retained through compaction and
invalidated on history replacement. They never stream or acquire Session inspection
controls. Compact operator entries show retained summaries until their original opens
(automatically when selected in Debug, on explicit expansion in Session);
Session and Debug share the same saved-original disclosure leases. A full-text SHA-256
key assigned at ingestion restores only unique saved-user references, never matching
truncated previews or timestamps. Identical messages without known references remain
ambiguous. Debug projects recovered text once an original is available. No missing
history, launch provenance or attachments are reconstructed.

## Read and size widget projection

Largest files read aggregates origin-bound file paths before its 5-KiB cutoff.
Native live reads use the worker's captured launch cwd; saved reads use their
session header cwd, not the currently selected workspace. Missing provenance keeps
relative paths distinct. The pure model removes only absolute POSIX slash/`.`
spelling aliases, not case, `..` or symlink differences. Genuine reads sum exact
returned bytes; receipt replay is rejected at ingestion. When shortening an absolute
path would collide with an unbound relative row, the list and widget-analysis evidence
keep the absolute label. Open targets remain the underlying file paths.

Both read widgets also show **inferred** rows: plain file reads recognised in a
successful Bash call. Pivan's Bash delegate (`piExtensions/bashReadInference.ts`)
recognises only `;`/`&&` chains of `cat`, `nl`, `head`, `tail`, `sed -n` line
ranges and `awk` `NR` ranges, tracking `cd` and literal assignments from the
invocation's origin; any pipeline, redirection, substitution, subshell, loop,
heredoc or glob yields none. `bashReadEstimate.ts` sizes each regular file from
its bytes and the selected lines when the command ran (bounded reads; unknown above
the cap) and attaches `details.pivanInferredReads`; model-visible output is
unchanged and any failure yields none. Native live and saved projections validate
it into the tool result's `inferredReads`, which survives compaction and reload.
No backfill exists for sessions saved earlier. Failed calls contribute nothing.

Inferred rows carry `basis: "inferred"`, an **Inferred** tag and a `≈` size,
and sort with exact rows under the same 5-KiB cutoff. Their identity includes the
basis, so one file read both ways gives two rows, and one Bash call counts once
across its live, compact and hydrated forms. Exact counts and totals exclude them;
headers add a separate `≈ … inferred` total only when inferred rows exist.
Widget-analysis evidence marks each row and contribution `exact` or `inferred`
and gives inferred contributions their source Bash tool ID and estimated bytes,
never returned bytes.

General's context-read list sorts by aggregate numeric bytes: available sizes first,
with recency retained for ties and wholly unavailable sizes. A single tool-result
presentation builder supplies full/compact size and duration rows; correlation order,
metric-specific name precedence, thresholds, measurements, compact identities and
bounded preview/detail policies remain independent and unchanged.

## Wasted tool calls

Pi flags every non-zero bash exit as an error, so most flagged results are expected
signals (failing tests, `rg` with no match, `git diff --exit-code`, CI-wait exit 2).
The Wasted tool calls widget counts only flagged results whose error text shows sloppy
tool use. `shared/toolFailureClassification.ts` classifies by tool name and error text
alone, with no model, setting or threshold, in this precedence: guard block, edit
mismatch, read offset beyond end of file, bash timeout, shell syntax/quoting, CLI
misuse, missing path. Bash missing-path matches only when the shell or command itself
reports it, so a test that prints `ENOENT` stays expected. Every other flagged result
is only counted as an expected exit and never listed; an operator-cancelled command is
counted nowhere.

`deriveAiSessionContext` exposes the wasted rows (with kind), a count per kind, the
distinct completed tool calls as the rate denominator and the expected-exit count, for
live and compacted results alike. The widget shows `N wasted · X.X% of M` (neutral, no
warning colour), a chip per kind, the offending rows (collapsed past five; each opens
AI Trace) and a muted expected-exit count. Compacted results are classified from the
text the activity log already holds.

## Targeted widget analysis

Five accessible list-header actions analyze largest files, context loads, longest
calls, largest non-read results and wasted tool calls. The common pure widget prompt owner
includes all threshold-qualified target rows (the Longest lasting tool calls and Largest tool results lists show every qualifying row; their cutoffs are 20 s and 5 KB inclusive),
every known aggregate read contribution and brief other-widget counts only. Raw tool
IDs are separate from UI inspection keys. Optional input/result hydrate references
retain distinct physical lines/message/block identity; snapshots without physical
lines and legacy compact records remain explicitly incomplete. Known path/offset/limit
scalars survive new compaction without retaining arbitrary input/result bodies.
Returned bytes are not disk file size. Foreign reference paths remain foreign, not
lines in the selected raw file. Analysis requests bounded lookup by exact file/tool ID
or recorded line, never whole-history mining or eager hydration.

Rendering only expresses the gesture; the hook retains a narrow origin snapshot
while the model/thinking confirmation is open. No prompt or session is created
before Start. The shared launch workflow checks workspace, registered source/RPC,
task and raw path before and after prompt-template IO. Widget analysis then samples
current eligible activity, including normal same-source appends. Friction proposal
also requires the selected entry's ordinal, heading and body to match on selection
and at both Start checks; it never retargets a changed entry.

Both actions forward optional choices to the existing ordinary opener with null
shell context; unset uses existing defaults. Cancel/unmount suppresses late
completion, stale context stays a visible error, and each fresh confirmation resets
choices. Both use [background wrench launch](session-launch-workflows.md#improvement-intake-and-historical-review).
Launching a Friction proposal grants no ticket-publication or implementation
approval; conversational approval and delegation remain separate.
No selected source hides the actions; each empty eligible list independently disables
its own action, including when its count badge is absent. No summary-strip/per-row
analysis action is added. File opening, AI Trace controls and Friction proposals keep
their existing owners. See [launch isolation](session-launch-workflows.md#improvement-intake-and-historical-review).

## Bulk derived-result lifetime

The module-level artifact selectors retain their latest computed result even when the
Cockpit has no mounted consumer. Reselect's weak memoization and `clearCache()` do not
by themselves release its strong `lastResult` reference. App-owned store middleware
therefore refreshes the artifact composite after existing session removal, unregister,
end and artifact clear facts reduce state, using current state rather than a fabricated
empty root. Surviving sessions retain their facts; navigation and native/session
ownership are unchanged. Ordinary streaming updates retain lazy projection behavior.
The refresh runs in `finally`, preserving downstream errors while reflecting any
already-committed removal state.

`cockpitReadModelLifetime.test.ts` uses the production store, synthetic bulk
artifacts, and a real React selector consumer that unmounts before closure.
It checks the cached results without a rescuing post-close selector read, plus
other-session preservation, repeated/reordered/missing close, artifact clear
and dispatch/failure semantics. This establishes a derived-cache
lifetime repair, not complete heap collection, physical memory savings, attribution
of production multi-GiB growth or prevention of every WebKit termination.

## Tab rail and availability

`features/cockpit/domain/taskCockpitShell.ts` owns the rail (`COCKPIT_TABS`,
`deriveCockpitTabAvailability`, `visibleCockpitTabs`, `resolveActiveCockpitTab`).
The primary order is Session, Indicators, Plan, Tech Spec, Checklist, Review, Friction,
Smoke, Git, Debug, Details. Trace is a smaller, unbadged secondary tab at the trailing
edge when space permits; two-row packing and horizontal overflow keep it reachable.

Unassigned sessions show only Session, Indicators and Debug, plus Trace for a live
epic assistant session whose epic exists (`epicTracePathForSession`: effective role
`epic`, no assigned task, including resumed sessions through the same identity
resolution). That Trace tab renders `epics/<epic>/trace.md` with the task trace view
through the session's ordinary trace read and file-watcher refresh, so an append updates it in
place, and shows "No epic trace entries yet" when the file is missing or deleted.

**Brief**, immediately after Indicators, is available only to a live, unassigned epic
assistant when at least one of its epic's `briefs/*.md` files was read, written or edited
successfully with a file tool. The most recent write/edit wins over reads; the picker
can override that default for the open session. Saved history reports these accesses
before bounding the display tail, so Resume needs no persisted selection or new
command. The chosen path uses the same Cockpit artifact reader and Workspace
file-watcher refresh as Trace. It opens relative links from the brief's folder and
can open the brief in the editor. A deleted or renamed brief stays in the picker
and shows a missing notice at its old path.

Task-only tabs follow the live session's effective assignment, not Sidebar selection,
role or catalog availability. Assigned sessions, including reviewers and workers,
show the full rail except for conditional tabs:

- **Tech Spec** needs readable content (including empty content).
- **Review** shows nonblank `review.md` as read-only Markdown in file order. It appears
  on a file change without selecting itself, and disappears when the file is removed or cleared.
- **Friction** and **Smoke** appear only while the task has friction entries or
  screenshots. A source known to be empty hides its tab. While a source is unknown
  (loading, hidden document, listing error) its tab stays available only if it is the
  selected one, so a viewing operator is never ejected and a loading rail does not
  flicker the tab in. Friction’s tab badge shows processed out of total entries; the view
  keeps all entries, labels their state and renders the outcome in the entry body.
- **Git** appears once the task records at least one repository feature branch
  (`taskHasRecordedFeatureBranch`): recorded presence only, not proof that a checkout
  or comparison is ready.

An unavailable or unknown saved tab (including a stale `diff` panel) projects Session without rewriting the saved user intent;
the Session dock stays mounted.

## Local smoke screenshot projection

Smoke projects the Cockpit task identity, not Sidebar selection. Nonpersisted `uiPrefs`
remembers a selected filename and gallery/detail presentation per open numeric Cockpit session, guarded by its RPC,
workspace and task identity. User navigation writes that single owner through
a current-registration/context check; removal, unregister, remapping and task/workspace
replacement invalidate affected bookmarks. Idle and artifact clearing are not closure.
Rail switches, Cockpit unmount and switching still-open sessions preserve independent
positions, even on the same task. There is no disk or frontend-reset recovery contract.
A fresh context opens a responsive thumbnail gallery; activating a card opens inline
detail. Previous/Next and scoped Left/Right keys do not wrap. Back/Backspace return
to the gallery's saved mounted scroll position and focus the current available card
(or first surviving card); returning changes presentation, not the filename bookmark.
Editing, modified/composing keys and other surfaces are not intercepted. Mode survives
rail/Cockpit remounts alongside the filename; scroll is a mounted-view mechanic only.
A session/context-keyed active viewer owns only disposable image resources; a single
Cockpit-local metadata hook supplies both the positive-only Smoke total badge and the
viewer.
Serialized discovery refreshes 2 seconds after settlement across selected tabs
while the Cockpit is mounted and document-visible. Missing/changed context,
listing failure and hiding clear the count; late or hidden results are rejected.
Only active Smoke mounts the image reader/viewer; background counts never read
or decode image bytes. Gallery cards within 160px of its scroll viewport demand
previews through one three-slot read/decode queue. Cancelled native reads keep their
slots until settlement; queued offscreen work is removed. Each preview is downsampled
to at most 320×200, without cropping, into a disposable object URL. Offscreen, detail,
hidden, unmounted and foreign-context work releases URLs and rejects late publication;
image bytes never enter Redux. Per-card failures leave neighboring cards usable and
can still be opened in detail. No persisted image cache or Session lifecycle change. Filename identity stays selected on arrival;
mtime/name order, Previous/Next boundaries, unavailable/deleted/error/empty states
are explicit. Missing filenames derive the first-available fallback; no metadata
completion writes UI intent, so transient loading/hidden/error lists never erase a
bookmark. A filename that reappears can resume until another gesture replaces it.
Reopening reads fresh facts and resolves the remembered name against current metadata. Late context/read completions cannot
publish into a different task, and unchanged versions reuse decoded evidence.

Typed `list_task_screenshots` / `read_task_screenshot` transport runs blocking native
work off the UI thread. Each request checks the selected workspace and canonical
`epics/Edddd-slug/Tdddd-slug` identity, validates a regular task checklist and opens
scratch components/files descriptor-relative with no-follow flags. Only the task's
`scratch.noindex/Edddd/Tdddd/evidence/screenshots/` directory is enumerated, never
source aliases or disposable runtime folders. List/read names use the finite
`evidence/screenshots/<filename>` namespace. No transport field or arbitrary nested path is added. Missing folders
are empty; permission/symlink/invalid roots are errors. Limits fail
visibly: 512 combined directory entries, 16 MiB selected bytes, 8192 pixels per dimension,
40 million pixels and 160 MB native decode allocation. PNG/JPEG/WebP/GIF only;
hidden temporary files are excluded. Size/inode/nanosecond-mtime versions reject
changed/replaced/deleted reads; native decoding rejects partial/corrupt payloads.
Captures publish atomically. Existing cleanup is unchanged and may remove evidence;
the viewer does not pin, recreate, export or delete screenshots.

<a id="exact-remaining-integration-seams"></a>

## Current integration owners

The checked inventory records named public imports, not directory exemptions or
pending ticket assignments. Workspace owns scan/read/reveal APIs; Editor owns tabs,
Markdown links and shared edit-window presentation; Git owns selection/status/diff
projections; Monitoring owns CI facts; Preferences owns preference UI intent. App
composition binds these APIs, root/store contracts and shared Redux logging.
Platform owns typed native transport; shared leaves own reused DTOs and presentation.
Cockpit imports its artifact parsers directly; the mixed parser barrel is removed.

The shared session/harness/diff reducers were deliberately not moved under Cockpit:
Kanban, session events and session launch also publish those facts. Putting them under
Cockpit while its UI consumes those features would create cycles or force a second
state owner. Future migrations use composition/public contracts, not private imports.
No native command, receipt format, persistence key or backend implementation changes.
Rollback is a source revert before consumers land; afterward use coordinated reverse
order or a compatible forward correction.
