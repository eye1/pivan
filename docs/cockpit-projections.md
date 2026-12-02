# Cockpit projections and artifact workflows

Cockpit is a read-model/presentation consumer of task and session facts.
It does not own native admission, Pi ingestion, Git transport or task publication.
Pending task activation is rejected (operator-approved) after the originating
session is unregistered or its RPC mapping changes.

## Public contracts and ownership

| Responsibility                      | Source / public consumer contract                                                                                                                                     |
| ----------------------------------- | --------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Artifact IO ordering and fallback   | `features/cockpit/application/artifactReads.ts`: `createCockpitArtifactReads`, `ArtifactReadCapabilities`                                                             |
| Task activation sequencing          | `features/cockpit/application/taskActivation.ts`: `activateCockpitTask`, `TaskActivationCapabilities`                                                                 |
| Artifact parsing/projection         | `features/cockpit/domain/`: friction, read-only tabs, progress and optional Tech Spec; reusable checklist/trace parsing in `shared/documents/`                        |
| Activity/inspection/diff projection | `features/cockpit/domain/`: activity browser, AI pin/stream projection, General widgets and session-file/category and stable-selection policy                         |
| Redux read adapters                 | `features/cockpit/state/cockpitSelectors.ts`, `sessionsSelectors.ts`                                                                                                  |
| Cockpit presentation                | `features/cockpit/ui/TaskCockpitPane.tsx`; hooks adapt projections and explicit user commands                                                                         |
| Editor reuse                        | Shared `shared/ui/StructuredChecklistPane.tsx`, `StructuredTracePane.tsx`, and `shared/editWindow.ts`; see [editor documents](editor-documents.md)                    |
| Shared edit/session facts           | `shared/cockpitFacts.ts`, `cockpitActivity.ts`, `diffRecords.ts`; existing `harness`, `sessions`, `diffRecords` reducers stay the single state owners                 |
| Shared activity identity            | `shared/aiActivityMessageIdentity.ts`, `piToolIdentity.ts`, `aiSessionContext.ts`; used by event/launch/session/Cockpit consumers, without Redux or UI                |
| Cross-feature composition           | `store/thunks/harnessThunks.ts`: binds Cockpit capabilities to workspace, editor, native services, shared reducers, receipt delivery, naming and Kanban planning cost |

The checked feature owner declarations, explicit outside-feature assignments and
named public entrypoint/dependency lists live in `tooling/frontend-ownership.json`.
Cockpit files derive ownership from their declared feature folder; complete browser
coverage and import graph checks still include every file. There is no new root store, persisted selection,
workflow bus or duplicate diff record. The root type barrel retains only consumed
compatibility exports; new inward contracts use leaf shared types.

The shared `AiTraceControl`/`MessageTraceControl` leaf components express an inspection
callback, not Cockpit navigation. Session interaction consumes them without importing
Cockpit UI. Shared legacy task-association/inference helpers serve launch/resume and
receipt composition; they are not duplicated inside Cockpit. Cockpit's artifact renderers import their own parser directly; shared document
parsers serve other consumers without an aggregate compatibility barrel.

The outer header accepts a thin session-control slot. The far-right
Tool-boundary guard checkbox consumes the session-interaction owner, not task
assignment or preferences; it remains available with “No live task.” Status, lane
and progress stay in the existing left title block. No live target means no control.

## Operation semantics

Select [artifact reads/activation](#artifact-reads-and-activation),
[Debug originals](#debug-original-disclosure), [activity browsing](#debug-activity-browsing),
[read/size widgets](#read-and-size-widget-projection) or
[targeted analysis](#targeted-widget-analysis-t1728), plus
[public ownership](#public-contracts-and-ownership). Disclosure/browser changes read
both Debug contracts; widget analysis also reads the projection it consumes.

## Artifact reads and activation

Artifact capabilities expose only session snapshots, task-path resolution, file reads
and fact publication. Load reads checklist/trace/friction/plan/tech-spec concurrently.
A missing checklist becomes empty text; other missing artifacts become null while
retaining their paths. Refresh reads touched paths only, preserving old content on
failure except Tech Spec, whose failed read clears its content. Empty content is
readable, distinct from missing content. No read operation has a file-write or
navigation capability.

Load and refresh share per-session, per-artifact publication tokens. A newer read
supersedes older results only for its touched artifacts; unrelated notifications and
disjoint reads do not discard useful work. Accepted results merge into the latest
cache, never a captured pre-read snapshot. Late completions reject changed task,
RPC mapping or registration, and refreshes also reject changed artifact paths.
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
captured activity, not the saved-transcript Indicators total. The header carries only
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

<a id="targeted-widget-analysis-t1728"></a>

## Targeted widget analysis

Five accessible list-header actions analyze largest files, context loads, longest
calls, largest non-read results and failures. The common pure widget prompt owner
includes all threshold-qualified target rows (numeric display caps are unchanged),
every known aggregate read contribution and brief other-widget counts only. Raw tool
IDs are separate from UI inspection keys. Optional input/result hydrate references
retain distinct physical lines/message/block identity; snapshots without physical
lines and legacy compact records remain explicitly incomplete. Known path/offset/limit
scalars survive new compaction without retaining arbitrary input/result bodies.
Returned bytes are not disk file size. Foreign reference paths remain foreign, not
lines in the selected raw file. Analysis requests bounded lookup by exact file/tool ID
or recorded line, never whole-history mining or eager hydration.

Rendering only expresses the widget gesture; the feature-local hook retains narrow
origin identity while a model/thinking confirmation is open. No prompt or session is
created before confirmation. The hook revalidates workspace, registered source/RPC,
task and raw path before and after prompt-template IO, then samples current eligible
activity coherently, including normal same-source appends. It forwards optional
choices to the existing ordinary opener with null shell context; unset uses existing
defaults. Cancel/unmount suppresses late completion; stale context stays a visible
error rather than selecting another source. Each fresh confirmation resets choices.

The selected Friction entry action uses the same confirmation UI but keeps its own
entry/role owner: ordinal, heading and body must still match at confirmation and
after template IO. Launching its proposal session grants no ticket-publication or
implementation approval. Existing conversational approval/delegation remains separate.
No selected source hides the actions; each empty eligible list independently disables
its own action, including when its count badge is absent. No summary-strip/per-row
analysis action is added. File opening, AI Trace controls and Friction proposals keep
their existing owners. See [launch isolation](session-launch-workflows.md#improvement-intake-and-historical-review-t1381).

<a id="captured-diff-categories-t1634"></a>

## Captured Diff categories

Diff projects captured session edits, not a complete disk or Git comparison. One
visible-files selector drives its badge, list, edit totals and selection fallback.
Worktree, Scratch and Task are independent filters; only Worktree starts
enabled. `uiPrefs.cockpitDiffFilters` is shared across Cockpit sessions for this app
run, allows all off and is never persisted. Selected paths stay per session.

Keyboard: activating a primary filename control
(including its nested text) focuses that row without scrolling, including on macOS
WebKit. With a file row focused, unmodified ↑/↓ selects the adjacent rendered row
and focuses it, exactly like a click, via a list-scoped handler
(`arrowFileNavigation.ts`); no wraparound, no global listener. Reveal/Open actions and
filter buttons are not navigation targets and viewer scrolling is untouched.

Ownership is exclusive: explicit app-worktree-root children and supported task
source aliases win over selected-workspace task scratch, then the actual workspace
`epics/` subtree. Legacy recorded task-local aliases and `repos/_worktrees` remain
classifiable without IO; primary clones, foreign roots and unresolved/traversing
paths are excluded. The existing root capability is read once per mounted workspace
with stale-completion rejection, never inferred from the repositories directory.
Unavailable physical-root context is visible; known source aliases still work.
While the capability read is pending, reconciliation does not erase a remembered
physical-worktree selection during Cockpit remount.

New edits refresh history and counts without replacing a still-visible selected
path. Missing/hidden selection falls back to the newest visible file, or null for
an empty result. There is no Diff follow/pin mode; shared edit tabs/All edits remain
unchanged. Raw captured facts are retained independently for ingestion and lifetime
regressions; filtering never rewrites history or grants file-read authority.

<a id="bulk-derived-result-lifetime-t1239"></a>

## Bulk derived-result lifetime

The module-level artifact and session-file selectors retain their latest computed
result even when the Cockpit has no mounted consumer. Reselect's weak memoization
and `clearCache()` do not by themselves release its strong `lastResult` reference.
App-owned store middleware therefore refreshes the artifact composite and both
session-file composites after existing session removal, unregister, end, artifact
clear and per-session diff-clear facts reduce state. Their transitive artifact and
hydrated-turn results advance too, using current state rather than a fabricated
empty root. Surviving sessions retain their facts; navigation and native/session
ownership are unchanged. Ordinary streaming updates retain lazy projection behavior.
The refresh runs in `finally`, preserving downstream errors while reflecting any
already-committed removal state.

`cockpitReadModelLifetime.test.ts` uses the production store, synthetic bulk edits
and artifacts, and a real React selector consumer that unmounts before closure.
It checks the cached results without a rescuing post-close selector read, plus
other-session preservation, repeated/reordered/missing close, artifact clear,
streaming laziness and dispatch/failure semantics. This establishes a derived-cache
lifetime repair, not complete heap collection, physical memory savings, attribution
of production multi-GiB growth or prevention of every WebKit termination.

## Tab rail and availability

`features/cockpit/domain/taskCockpitShell.ts` owns the rail (`COCKPIT_TABS`,
`deriveCockpitTabAvailability`, `visibleCockpitTabs`, `resolveActiveCockpitTab`).
The primary order is Session, Indicators, Plan, Tech Spec, Checklist, Friction, Smoke,
Diff, Git, Debug, Details. Trace is a smaller, unbadged secondary tab at the trailing
edge when space permits; two-row packing and horizontal overflow keep it reachable.

Unassigned sessions show only Session, Indicators, Diff and Debug. Task-only tabs
follow the live session's effective assignment, not Sidebar selection or catalog
availability. Assigned sessions show the full rail except four conditional tabs:

- **Tech Spec** needs readable content (including empty content).
- **Friction** and **Smoke** appear only while the task has friction entries or
  screenshots. A source known to be empty hides its tab. While a source is unknown
  (loading, hidden document, listing error) its tab stays available only if it is the
  selected one, so a viewing operator is never ejected and a loading rail does not
  flicker the tab in.
- **Git** appears once the task records at least one repository feature branch
  (`taskHasRecordedFeatureBranch`): recorded presence only, not proof that a checkout
  or comparison is ready.

An unavailable saved tab projects Session without rewriting the saved user intent;
the Session dock stays mounted.

<a id="local-smoke-screenshot-projection-t1180"></a>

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
legacy `tmp/Edddd/Tdddd/screenshots/` and categorized `evidence/screenshots/`
directories are enumerated, never source aliases or disposable runtime folders.
Categorized list/read names use the finite `evidence/screenshots/<filename>`
namespace; legacy names/bookmarks remain unchanged and equal basenames cannot
collide. No transport field or arbitrary nested path is added. Missing folders
are empty; permission/symlink/invalid roots are errors. Limits fail
visibly: 512 combined directory entries, 16 MiB selected bytes, 8192 pixels per dimension,
40 million pixels and 160 MB native decode allocation. PNG/JPEG/WebP/GIF only;
hidden temporary files are excluded. Size/inode/nanosecond-mtime versions reject
changed/replaced/deleted reads; native decoding rejects partial/corrupt payloads.
Captures publish atomically. Existing cleanup is unchanged and may remove evidence;
the viewer does not pin, recreate, export or delete screenshots.

## Protected evidence boundaries

Moved to [evidence](evidence/cockpit-projections.md#protected-evidence-boundaries).

## Representative change-impact probe

Moved to [evidence](evidence/cockpit-projections.md#representative-change-impact-probe).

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
