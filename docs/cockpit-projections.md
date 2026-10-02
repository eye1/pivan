# Cockpit projections and artifact workflows

T0996 makes Cockpit a read-model/presentation consumer of task and session facts.
It does not own native admission, Pi ingestion, Git transport or task publication.
The only behavior correction is operator-approved rejection of pending task
activation after the originating session is unregistered or its RPC mapping changes.

T1108 adds shared Kanban/Cockpit detail fields for explicit v3 phase, work
condition, declaration freshness, app connection and recorded worker outcome.
The [task-state contract](task-state.md) owns semantics; this read model never
infers phase from progress, connection or a CI result. A disconnected worker may
retain QA/Working, and QA/Blocked may remain connected. No new Redux authority or
navigation side effect is introduced.

## Public contracts and ownership

| Responsibility                      | Source / public consumer contract                                                                                                                                     |
| ----------------------------------- | --------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Artifact IO ordering and fallback   | `features/cockpit/application/artifactReads.ts`: `createCockpitArtifactReads`, `ArtifactReadCapabilities`                                                             |
| Task activation sequencing          | `features/cockpit/application/taskActivation.ts`: `activateCockpitTask`, `TaskActivationCapabilities`                                                                 |
| Artifact parsing/projection         | `features/cockpit/domain/`: friction, read-only tabs, progress and optional Tech Spec; reusable checklist/trace parsing in `shared/documents/`                        |
| Activity/inspection/diff projection | `features/cockpit/domain/`: activity browser, AI pin/stream projection, General widgets and session-file/diff-follow policy                                           |
| Redux read adapters                 | `features/cockpit/state/cockpitSelectors.ts`, `sessionsSelectors.ts`                                                                                                  |
| Cockpit presentation                | `features/cockpit/ui/TaskCockpitPane.tsx`; hooks adapt projections and explicit user commands                                                                         |
| Editor reuse                        | Shared `shared/ui/StructuredChecklistPane.tsx`, `StructuredTracePane.tsx`, and `shared/editWindow.ts`; see [editor documents](editor-documents.md)                    |
| Shared edit/session facts           | `shared/cockpitFacts.ts`, `cockpitActivity.ts`, `diffRecords.ts`; existing `harness`, `sessions`, `diffRecords` reducers stay the single state owners                 |
| Shared activity identity            | `shared/aiActivityMessageIdentity.ts`, `piToolIdentity.ts`, `aiSessionContext.ts`; used by event/launch/session/Cockpit consumers, without Redux or UI                |
| Cross-feature composition           | `store/thunks/harnessThunks.ts`: binds Cockpit capabilities to workspace, editor, native services, shared reducers, receipt delivery, naming and Kanban planning cost |

The checked exact inventory and public entrypoint/dependency lists remain
`tooling/frontend-ownership.json`. There is no new root store, persisted selection,
workflow bus or duplicate diff record. The root type barrel retains only consumed
compatibility exports; new inward contracts use leaf shared types.

The shared `AiTraceControl`/`MessageTraceControl` leaf components express an inspection
callback, not Cockpit navigation. Session interaction consumes them without importing
Cockpit UI. Shared legacy task-association/inference helpers serve launch/resume and
receipt composition; they are not duplicated inside Cockpit. The aggregate parser
barrel remains app composition for unmigrated consumers; Cockpit's artifact renderers
import their own parser directly.

## Operation semantics

Artifact capabilities expose only session snapshots, task-path resolution, file reads
and fact publication. Load reads checklist/trace/friction/plan/tech-spec concurrently.
A missing checklist becomes empty text; other missing artifacts become null while
retaining their paths. Refresh reads touched paths only, preserving old content on
failure except Tech Spec, whose failed read clears its content. Empty content is
readable, distinct from missing content. No read operation has a file-write or
navigation capability.

Load and refresh share per-session, per-artifact publication tokens (T1053).
A newer read supersedes older reads of the same artifact, not disjoint artifact reads.
Accepted fields merge into the current snapshot, so an adjacent artifact cannot
restore stale checklist content. Unrelated notifications do not invalidate matching
pending reads. Late results check task identity and RPC mapping/registration; refresh
also checks all captured artifact paths. Absent sessions cannot receive publication.
Refresh failures preserve the latest cache (except Tech Spec). These are frontend
publication checks, not native IO cancellation or a filesystem transaction. They do
not claim ABA-proof identity across an unobserved remove/recreate with identical IDs.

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

AI inspection accepts narrow log/browser/session/pin snapshots. Missing, filtered,
foreign-session and changed-session-path pins remain unavailable; they never silently
select another record. Only Latest follows the live stream. Redux `uiPrefs` keeps the
single pin; hooks do not mirror it. User commands retain their existing UI intent and
transport/error behavior, including compact hydration's existing no-reference no-op.
Session dock mounting remains stable across Cockpit tab switches.

## Completed tool timing (T1119)

General's existing longest-call widget ranks only trustworthy **Total** intervals
(Preparation + Execution), with the same top-10 and 5s Total threshold. Execution
is the main badge; Preparation and Total remain visible on the row. Completed calls
with unavailable Total are counted separately, excluded from ranking, and shown in
a bounded recent unranked list with any individually trustworthy phase preserved.
The wrench evidence packet uses the same model and explicitly labels all bases.

`shared/toolTiming.ts` derives intervals from optional `frontend-observed-v1`
observations retained on each exact call's result. Preparation starts at the first
observed argument-streaming event, not earlier AI thinking. Execution is the
frontend-observed tool-use-start to result-arrival interval, **not CPU time** or
exact subprocess instrumentation. Finite, nonnegative, matching and chronological
facts are required. Missing streaming does not establish zero Preparation; explicit
coincident observations can. Legacy `durationMs` alone supplies neither phases nor
trustworthy Total, and history is never rewritten or guessed from adjacent calls.

The session reducer keeps the live pending `startedAt` independently. Parallel
calls retain their own argument streams across another call's start. Bounded facts
survive activity compaction and remain authoritative over raw-history hydration;
releasing hydrated bodies does not release timing evidence. Duplicate execution
starts or reused completed identities do not supply a start to another result.
No native timing protocol, persisted ticking counter or phase sort selector is added.

## Protected evidence boundaries

- Baseline on `20da3996`: seven required suites, 149 tests, passed before edits.
- Two new connected activation-lifetime regressions failed on unchanged production;
  operator approved only the late-origin rejection correction. Original expectations
  were not changed; the 36-test thunk suite passes with the guard.
- `CockpitWorkflowStory.test.tsx` passed before extraction and remains connected to
  production assignment/artifact thunks, parsers, Redux reducers/selectors, read-only
  rendering and AI/diff inspection. It protects task switch with a late old read,
  missing Tech Spec, malformed/unstructured fallback, unchanged navigation, foreign
  AI pin and kept-mounted disclosure identity. Only file/RPC service edges and the
  native Session portal are replaced. It is not native execution/disk-write proof.
- `CockpitWatcherProgress.test.tsx` connects native listen/read seams to real watcher
  routing/queue, artifact thunks, summary refresh, Redux and header/badge/body rendering.
  It covers ordinary background/revisit, same-task sessions, burst/non-atomic settle,
  cancellation and dirty-editor/selection preservation. Native summary responses use
  canonical parser-derived fixture facts; actual disk/watcher proof remains smoke.
- Existing Cockpit/inspection/selector/parser/session and watcher regressions remain;
  test import/mock paths move with their owners, not expectations or discovery rules.
- `cockpitWorkflows.test.ts` directly exercises real workflows/projections with small
  external read/fact doubles: missing/error content, out-of-order reads, removed
  sessions, changed tasks, unrelated notifications, explicit/watcher context, origin
  invalidation and effect failures. These complement the connected story.
- `serviceInvokeWrappers.test.ts` verifies actual file adapter serialization plus
  empty/Unicode/malformed content and missing/permission rejection compatibility.
  Invoke is replaced; this is not native filesystem proof.
- `frontendFeatureBoundaries.test.ts` runs the real ESLint config's negative and valid
  controls for inward imports, type/barrel escapes, public renderers, private commands,
  effect globals, raw transport and facts-only external composition. Existing A13–A17
  routes follow moved files; no rules, tests or thresholds are excluded.
- Final isolated app smoke supplies native read/watcher and on-disk integrity evidence,
  with explicit real-versus-fixture limits recorded in the task/PR. Screenshots prove
  visible state, not assignment atomicity or backend authority.

## Representative change-impact probe

Probe, not an added feature: explain adding one artifact projection and its missing
state without changing shared parsing or native IO.

Before: read the mixed `harnessThunks` load/refresh operations, sessions reducer fields,
Cockpit selectors, TaskCockpitPane parsing/tab setup and artifact renderers. Receipt,
planning-cost, naming and tab-refresh details obscure artifact ordering. Test setup
needs a full store even for read ordering or fallback policy.

After: start at `artifactReads` for the explicit read/fallback/publication contract and
`domain/artifactProjection` for render-ready tabs/progress/absence. Inspect the small
capability mapping and existing state fields only for a genuinely new persisted fact.
Existing parsers and the shared renderer remain single-owned; no unrelated receipt,
name, cost, Pi ingestion or Git implementation must change. Direct tests use a small
session snapshot/read double; the connected story still tests the real adapter and UI.
The number of fields needed for a genuinely new artifact is not magically eliminated,
and this change makes no line-count or performance claim. The benefit is local policy
reasoning and independently reproducible concurrency evidence, not relocation alone.

## Exact remaining integration seams

The inventory records every retained outer-to-legacy import, not directory exemptions.
Workspace scan/read/reveal integration is consumed pending T0997; tab/Markdown link and
edit-window presentation pending T0998; Git selection/status/diff transport and
`taskGitState` pending T0999; CI detail facts pending T1001; preference UI intent pending
T1002. T1003 owns root DTO/hooks/shared presentation, parser aggregation, shared Redux
logging registration and final app composition. Existing other-feature removal owners
remain unchanged. No T0996 compatibility edge is left unowned.

The shared session/harness/diff reducers were deliberately not moved under Cockpit:
Kanban, session events and session launch also publish those facts. Putting them under
Cockpit while its UI consumes those features would create cycles or force a second
state owner. Future migrations use composition/public contracts, not private imports.
No native command, receipt format, persistence key or backend implementation changes.
Rollback is a source revert before consumers land; afterward use coordinated reverse
order or a compatible forward correction.
