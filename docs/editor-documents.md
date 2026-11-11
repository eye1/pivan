# Editor documents and presentation

T0998 separates document decisions/IO sequencing from Redux, Monaco and Markdown
presentation. It also fixes the operator-approved pre-existing autosave race where
an older completion replaced newer unsaved keystrokes. Native writes and backend
semantics are unchanged.

## Ownership and API

- `src/features/editor/commands.ts`: public open, system-open, save, explicit refresh,
  fact-only clean-tab refresh, artifact-open, user cockpit-tab intent and `userOpenEditor` commands.
  Other features do not import private thunks or adapters. This module imports no UI.
- `application/documents.ts`: `createDocumentOperations(DocumentIO)` owns open/revisit,
  Sources routing, save acknowledgement/error handling and refresh generations.
  `DocumentState` supplies only document facts/callbacks, not a root store or React setters.
- `domain/documents.ts`: open requests, routing, read-ready tab construction and refresh
  eligibility/freshness. `domain/tabView.ts` and `domain/markdownLinks.ts` are pure view
  rules/link resolution. These modules have no React, Redux, Tauri, timers or Monaco.
- `adapters/documentIO.ts`: existing workspace/Sources native wrappers, preserving their
  wire payloads, rejection behavior and image capability. `saveEcho.ts` owns the existing
  two-second workspace-save marker (before writing, cleared on failure).
- `state/`: tabs/recents remain the same root reducers/actions and state owners; selectors
  project physical/virtual tabs. No new persistence or recents migration. The existing
  modal is Workspace-owned, not an editor copy.
- `ui/`: TabEditorPane retains its active-only Monaco lifetime, autosave debounce,
  snapshots, preview scroll and restore timing. AgentDiffViewer owns agent-tab
  presentation using shared edit pagination and explicit selection callbacks;
  [editor composition](frontend-app-composition.md#editor-composition-responsibilities-t1018)
  records its connected evidence and shell boundary. MarkdownPreviewPane chooses structured
  versus fallback rendering. RecentsPickerModal retains keyboard/selection behavior.
- `shared/editorTabs.ts`: shared OpenTab discriminants and view snapshot format; the root
  DTO barrel re-exports them for existing consumers. Edit revision is separate transient
  slice metadata, not a new OpenTab wire field or duplicate text buffer.
- `shared/documents/`, `shared/ui/`, `shared/rendering/`: shared checklist/trace parsing
  and rendering, Markdown search, Mermaid lazy/sanitized rendering, static diff rows and
  syntax coloring. Git/Cockpit still own feature-specific diff/session policy.
  `shared/editWindow.ts` holds only reusable pagination/contiguous-edit projection.
- `surfaces/EditorArea.tsx` remains app composition: it mounts the same keyed document,
  Git, Cockpit, session and Kanban surfaces. `shared/ui/globalDrag.ts` is explicitly
  effectful presentation, separated from the old mixed `lib/editor.ts` module.

The checked inventory declares all public state/selector/UI contracts and an acyclic
feature graph pointing **toward editor**, never editor back into Workspace/Cockpit.
Shared renderer modules carry no feature navigation/IO policy. Exact remaining outer
edges (root store/hooks, preferences, native wrappers, formatting and shared UI) are
listed in `tooling/frontend-ownership.json`; T1003 owns final app/platform/shared
composition, T1002 retains preferences, and T0999 owns the existing Git URL resolver.
No directory-wide dependency exclusion was introduced. A13–A17 rules continue at moved
paths, including shared renderer UI/logic; inward/private/type-import rejection fixtures
exercise the real ESLint configuration.

## Immutable built-in documents (T1708)

`openBuiltInAsset(key)` reads only enrolled compiled text and opens/reuses a distinct
`built-in` tab. The logical `pivan-bundled://` identity is not a filesystem path.
The existing Markdown presentation defaults to Preview, with the normal Source toggle
for full literal text; both modes retain a visible Read-only label and meaningful
skill-relative/template identity. Skill-entry YAML metadata is omitted only from
Preview, avoiding an accidental oversized heading; Source preserves all original bytes.
Placeholders are never substituted. Built-in
links/images grant no filesystem or OS-open route.
These tabs participate in transient Editor recall, not physical recents, autosave,
watchers, disk refresh, Sources acquisition or OS fallback. Save rejects their kind
independently of the UI flag. Stale/aborted reads cannot replace newer navigation
or a changed workspace; existing dirty physical tabs remain untouched.

## Editor return navigation (T1236)

EditorArea exposes Editor after Cockpit/Kanban, with command-only ⌘7. Its selected
state projects a document, read-only log preview or explicit empty Editor, not the
last clicked control. A visible Kanban overlay takes precedence; diff presentations
retain their explicit routes and select no main control. Startup remains Kanban.

`tabsSlice.documentViewHistory` is a transient, open-tab-bounded MRU of explicit
project-file/task-artifact and owned log-preview views (including readonly
documents/images and Sources outside the workspace path). Explicit log opens,
revisits, activation and close fallback share that history with documents;
content refresh, snapshots, selector reads and Cockpit/diff visits do not.
A retained log is eligible only when its owner matches the current workspace root;
explicit activation cannot enroll a foreign-workspace log. With no valid previous
tab, close fallback prefers the remaining viewed order over tab insertion order.
`documentWorkspaceRoot` scopes recall: authoritative workspace load/summary facts
invalidate only history on a root mismatch, never navigate. These exact fact action
types are matched without an editor-to-workspace module dependency. App restart
also starts with empty history; nothing is persisted.

The public `userOpenEditor` action chooses the most recent eligible still-open ID,
or the nonphysical `EDITOR_EMPTY_TAB_ID`. It advances the existing activation-request
identity even on repeat, dismissing a Kanban overlay without replacing a tab,
reading disk, granting editability or touching content/mode/view snapshots. The
active selector suppresses Cockpit fallback only for that explicit empty marker;
normal file, Cockpit and Kanban gestures leave it. Closed tabs are never reopened.

## Recent positions after frontend reset (T1393)

The bounded recents owner now receives actual cursor/scroll metadata from the active
editor: Monaco events coalesce for 250 ms without reading draft text; the existing
preview/release snapshot event supplies the same small position projection.
Reopening moves the recent entry without erasing its position. A keyed explicit
file mount consumes that position once when no current tab view exists; it does
not follow subsequent recents updates or override a current view snapshot. Paths
still require ordinary file admission. No physical tabs, drafts, selections or
full Monaco snapshots enter the native-lifetime checkpoint. Full app restart
remains blank. See [frontend recovery](frontend-reset-recovery.md).

## Compatibility and concurrency

Cockpit Indicators' Largest files read and Context files read preserve project
opening for workspace paths, but external inspection uses the existing read-only
`task-cockpit` request, as do explicit Pi read-file references. Canonical repository
previews use native bounded admission, not Sources catalog availability; they never
acquire a source checkout or save/autosave authority. Separate inspection tab identity
preserves existing editable project/Sources tabs and dirty buffers. Lexical click
routing expresses intent only; native canonical containment remains the read authority.
Explicit Sources editing and project `.log` routing retain their existing contracts. If an explicitly opened local regular file is outside the applicable native preview roots, the shared opener can delegate it to the OS default app without creating a tab or recording an internal visit. Native classification rechecks the selected workspace and path; invalid Sources requests, other read errors and stale or cancelled requests do not gain this fallback. Save and passive refresh never trigger it.

Catalog-known project paths acquire an explicit source checkout; ordinary watcher/Pi
refresh never reads Sources. Existing source tabs refresh only on explicit revisit or
source refresh. Read-only artifacts/images reject save. App-owned [bundled skill Markdown](bundled-harness-skills.md) previews also reject save; the native preview grant is limited to regular known helper/skill files under the exact app-owned generation root, not package files, symlinks or mutations. Unknown/binary files use the
system app. Errors remain workspace notices, and best-effort bulk refresh ignores failed
reads without activating a tab. Generations reject an older refresh; current existence,
path, saved content and dirty state are rechecked before publication.

Keystrokes remain in Monaco. The first edit in a burst marks Redux dirty, without copying
text per key. Starting autosave re-arms that notification so the first edit during IO
advances a transient revision. Save completion acknowledges the disk content but only
replaces the released content snapshot/clears dirty when the captured revision still
matches. A newer local buffer is therefore not mistaken for the completed write.
Existing direct saved actions without a revision keep their compatibility behavior.
The next autosave reads the live buffer. Native write ordering, cancellation, durability
and external-writer coordination are not redesigned or certified by this correction.

Explicit destructive worktree removal pauses new saves for the path while its confirmation modal is open. Native source IO serializes already admitted writes with removal and revalidates subsequent writes. Success retains matching tabs read-only and dirty (their disk copy is gone), advances their edit revisions against late save acknowledgements, and preserves Monaco text for copying elsewhere. Dirty buffers are never eligible for disk refresh, including read-only recovery buffers. This does not mirror editor text in Redux or terminate external writers. See [manual removal](sources-browser.md#confirmed-worktree-removal).

The existing explicit active-Markdown refresh path and open-request timing are preserved;
they are not claimed to acquire the bulk-refresh generation contract. No broad concurrency
or native atomicity claim follows from this extraction.

## Read-only tool log previews (T1185)

Tool-input/output path buttons in Cockpit Session and Debug (formerly AI Trace)
use public `openFile` project opening, shared with the workspace and Sources trees
(T1240). Project paths whose final extension is `.log` (case-insensitive) delegate
to the existing `userOpenLogPreview`; other recognized files retain normal text,
Markdown, image, catalog-checkout and system-app routing, including ordinary-reader
rejections. Recognition preserves the original text and performs no IO, and tool
activation requires the originating workspace to remain selected. Explicit
system-open and non-project artifact/cockpit commands keep their existing behavior.

Only explicit activation opens/reuses a transient log tab keyed by owner workspace
and admitted canonical path. The tab has no Monaco buffer, autosave, ordinary-file
refresh or Sources watcher. An explicit outside-root log open may instead delegate to the system app after native log-root classification; admitted logs, including temporary-root logs, retain the viewer. Revisit from either tree or tool
links reuses the preview and its setting/view; existing dirty document tabs remain
intact rather than being migrated or replaced.

Explicit readable log opens/revisits also record their admitted canonical path in
⌘E Recent files, using the existing path-deduplicated, 20-entry MRU. Click and keyboard
selection reopen through the same read-only log route; closed previews start On,
while retained previews keep their snapshot and Auto-refresh choice (including Off). Rejected,
unavailable, canceled and stale opens do not enroll/reorder recents; passive snapshot
refresh never records visits. Existing recent entries remain when a path later fails.
Logs highlight Editor and participate in same-session Editor/⌘7 recall (T1550).
Return reuses the retained preview, lifetime, snapshot and view without an initial
tail read or changing Auto-refresh. Off remains Off; On resumes through the existing
visible-preview refresh controller. Viewed error previews remain recallable with
their truthful status, without enrolling failed reads in Recent files.

Bash inputs recognize complete simple ordinary operands ending in `.log`, including
quoted paths, proven originating-call PIVAN values, straight-line aliases and cwd.
Command names, attached options, assignments, embedded programs, directories and
diagnostic file:line references are not ordinary operands. Redirect/tee destinations
and printed output keep their existing non-`.log` simple-file recognition. Unknown
or invalidated origin facts remain inert; recognition never consults current shell
state or probes files, and incomplete streaming operands wait for a terminator.

Simple `.log` operands retain recorded PIVAN values and proven straight-line
bindings across newline, `;`, `&&` and pipeline boundaries independently of CLI
names (T1271). Unrelated status assignments such as `result=$?` do not erase log
bindings. Explicit reassignment uses the proven new value, or removes the affected
binding when unsupported; later ordinary commands never restore stale origin.
`printf` assignment mode (including quoted/expanded `-v`) and unproven options
invalidate log bindings; compound/unsafe expressions remain excluded. Cwd and
physical-alias proof remain conservative, and non-log destinations/output retain
their existing recognition/context policy. This is origin-based file navigation,
not certification of hidden shell-function effects or executed shell state.

`workspace_ops/log_tail.rs` authorizes each read against the current selected
workspace, concrete catalog Git checkouts, registered app-owned worktrees and
concrete platform temporary roots. It opens a regular file through no-follow,
nonblocking descriptor traversal after canonical admission and rechecks selection.
A 512-byte header sample and at most 64 KiB recent tail are classified as text;
this is bounded sampling, not certification of every unobserved byte. Missing,
nontext, rejected and unavailable outcomes stay in the preview. The UI displays
at most 1000 lines and discloses omitted history rather than counting the file.

New/reopened tabs start with the **Auto-refresh** checkbox checked (On). The
icon-only Refresh button has an accessible name and tooltip and reads once, including
when Auto-refresh is Off. Automatic refresh reads immediately while displayed, then
one second after each completion. The controller serializes reads across effect
disposal/remount. Other tabs/surfaces, minimized windows and native Hide suspend
refresh without changing the checkbox. Losing foreground focus alone does not pause
a still-visible viewer. On resumes on return/restore, while Off keeps its snapshot.

The feature-local refresh hook disposes on document visibility changes/unmount and
checks native window visibility/minimization before log IO and publication: WebKit's
visibility event can lag native minimization. Unknown/failed native visibility is
ineligible, never permission for speculative log reads. Already-admitted native IO
cannot be aborted, but disposed/hidden results cannot publish or restart timers.
Canceled explicit requests are consumed rather than silently replayed on return.
Lifetime, request and owner identity guards reject late results, and changed canonical
targets are not shown. No global preference, background watcher or focus policy is added.

Log text always soft-wraps to the viewport, including unbroken paths/URLs and
preserved spaces/tabs; source text and explicit newlines are unchanged. This is
scoped to read-only log previews, not ordinary editors or other preformatted text.
The view retains a UTF-8 logical-line byte anchor and a bounded pixel offset within
its measured rendered height, rather than assuming fixed-height rows. Width reflow
and refresh keep Follow at the bottom only when already following; when reading,
they retain the logical anchor without silently enabling Follow on scrollbar clamp.
Obsolete horizontal positions are normalized to zero. Resize observation is local
to the mounted preview and disposed on tab changes. Observed shrink/inode replacement
or anchor eviction restores the closest retained position without enabling Follow;
the limited-history notice explains the reset. Closing destroys the transient
setting, while ordinary tab switches retain it.

Connected `toolLogPreview.test.tsx` covers real event/fact/reducer/render/editor
command collaborators, final-only provenance, streaming tokens and view lifecycle;
only native transport, time and DOM geometry are replaced. Native filesystem and
offline SDK tests supply separate authority/capture evidence. Run the production
SDK fixture with `npm run smoke:tool-log-origin -- <fresh-task-scratch-child>`;
optionally append an explicit installed SDK package root when the prepared source
bundle is unavailable. It uses a private home/settings and no provider call.
Actual dev-app smoke is still required for delivery.

## Protected evidence

Baseline `fefe537d`: six existing suites, 132 passing tests. Before extraction the new
connected delayed-save story failed with **newer unsaved edit → first edit**. Its assertion
was preserved; the approved correction makes it pass.

| Boundary                                              | Real collaborators                                                                                                                                                                   | Replaced/limits                                                                                                                                         |
| ----------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------ | ------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `editorDocumentStory.test.tsx`                        | Public commands, application/domain, production native wrappers, Redux selectors/reducers, subscribed TabEditorPane, actual debounce/completion wiring                               | Tauri invoke, imperative Monaco view and clock; fake files are not durable disk proof                                                                   |
| Protected story                                       | Open/edit/autosave/close/reopen identity and text; failed-save buffer, dirty refresh, read-only rejection, unrelated selection/file; delayed save preserves newer text and next save | Original expectations retained, no workflow or reducer doubles                                                                                          |
| Existing tabs/EditorArea/TabEditorPane/Sources suites | Existing real command/reducer and presentation boundaries                                                                                                                            | Existing service/view doubles preserved; static-prop view tests alone do not prove subscribed completion                                                |
| `documentOperations.test.ts`                          | Framework-independent workflows and real routing/freshness models                                                                                                                    | Narrow outward state and IO capabilities; closed/dirty/saved-during-read rejection, Sources revisit/exclusion, readonly/image/system routing and errors |
| Shared IO contract in same suite                      | Same text/error scenarios against capability double and production adapter                                                                                                           | Only native invoke replaced for adapter; explicit workspace/source command/payload assertions, not native persistence                                   |
| Renderer/dependency suites                            | Same structured/fallback, lazy/rendering, diff limits and real ESLint/import resolution                                                                                              | Parser mocks only relocated to their direct modules; graph valid controls updated to the actual new owners                                              |

Final isolated dev-app smoke supplies separate real disk-before/after evidence and
inspected UI screenshots. Test doubles are never substituted for that gate.

## Change-impact probe (not a new feature)

Probe: explain changing one document-routing decision without reading unrelated renderers
or transport implementations.

Before: `store/thunks/tabsThunks.ts` mixed tab policy, routing, native calls, error display,
root Redux and cockpit intent. Reasoning required the mixed root DTO/path barrel and both
service wrappers; tests required a Redux store plus multiple service mocks.

After: begin at `commands.ts`, then the `OpenDocumentRequest`/`documentRoute` contract.
Routing and opened-tab decisions live together in `domain/documents.ts`; the application
contract states effects, rejection and refresh freshness. Direct scenarios need only
capabilities and model literals. The Redux adapter matters only for changed state effects;
transport/renderers do not need edits or implementation reads. Existing connected tests
remain the integration anchors. This adds one intentional state adapter seam, not a
universal service framework. Shared presentation removed the prior editor↔Cockpit ownership
pressure rather than hiding it in an import exemption.

Old physical paths were removed after updating static/lazy/test imports and source-path
fitness tests. Root type and Cockpit edit-window re-exports remain live, explicit
compatibility contracts; they are not abandoned duplicate implementations.
