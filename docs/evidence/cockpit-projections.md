# Evidence — Cockpit projections and artifact workflows

← [Cockpit projections and artifact workflows](../cockpit-projections.md)

How changes to this area were tested, rolled out or migrated. Review and maintenance
background only, not a required read; the guide owns current behavior.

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

## Contract wording provenance

Separated during T1863 from baseline `b92ab7fc9cc0770c39eef9b30bfae02e2ec280d8`. Original excerpts
retain constraints, reasons, examples, measurements and qualifications, including
obsolete ownership promises. They do not amend the current guide.

### 1. docs/cockpit-projections.md — Cockpit projections and artifact workflows (baseline L3)

``````````text
Cockpit is a read-model/presentation consumer of task and session facts (T0996).
It does not own native admission, Pi ingestion, Git transport or task publication.
Pending task activation is rejected (operator-approved) after the originating
session is unregistered or its RPC mapping changes.
``````````

### 2. docs/cockpit-projections.md — Public contracts and ownership (baseline L30)

``````````text
The shared `AiTraceControl`/`MessageTraceControl` leaf components express an inspection
callback, not Cockpit navigation. Session interaction consumes them without importing
Cockpit UI. Shared legacy task-association/inference helpers serve launch/resume and
receipt composition; they are not duplicated inside Cockpit. The aggregate parser
barrel remains app composition for unmigrated consumers; Cockpit's artifact renderers
import their own parser directly.
``````````

### 3. docs/cockpit-projections.md — Public contracts and ownership (baseline L37)

``````````text
The outer header accepts a thin session-control slot (T1486). The far-right
Tool-boundary guard checkbox consumes the session-interaction owner, not task
assignment or preferences; it remains available with “No live task.” Status, lane
and progress stay in the existing left title block. No live target means no control.
``````````

### 4. docs/cockpit-projections.md — Operation semantics (baseline L62)

``````````text
Confirmed task Start explicitly refreshes the canonical workspace summary and the
originating session's checklist artifact after guarded lifecycle persistence (T1412).
The existing In progress → Active badge projection consumes those facts; no shadow
status, model edit, navigation or watcher delivery is required. Refresh retains the
same per-artifact/task/RPC/registration stale-result rejection described above.
``````````

### 5. docs/cockpit-projections.md — Captured Diff categories (T1634) (baseline L189)

``````````text
Keyboard (T1765, repaired by T1782): activating a primary filename control
(including its nested text) focuses that row without scrolling, including on macOS
WebKit. With a file row focused, unmodified ↑/↓ selects the adjacent rendered row
and focuses it, exactly like a click, via a list-scoped handler
(`arrowFileNavigation.ts`); no wraparound, no global listener. Reveal/Open actions and
filter buttons are not navigation targets and viewer scrolling is untouched.
``````````

### 6. docs/cockpit-projections.md — Local smoke screenshot projection (T1180) (baseline L260)

``````````text
Smoke projects the Cockpit task identity, not Sidebar selection. Nonpersisted `uiPrefs`
remembers a selected filename and gallery/detail presentation per open numeric Cockpit session, guarded by its RPC,
workspace and task identity (T1494). User navigation writes that single owner through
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
viewer (T1195).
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
``````````

### 7. docs/cockpit-projections.md — Exact remaining integration seams (baseline L321)

``````````text
The inventory records every retained outer-to-legacy import, not directory exemptions.
Workspace scan/read/reveal integration is consumed pending T0997; tab/Markdown link and
edit-window presentation pending T0998; Git selection/status/diff transport and
`taskGitState` pending T0999; CI detail facts pending T1001; preference UI intent pending
T1002. T1003 owns root DTO/hooks/shared presentation, parser aggregation, shared Redux
logging registration and final app composition. Existing other-feature removal owners
remain unchanged. No T0996 compatibility edge is left unowned.
``````````
