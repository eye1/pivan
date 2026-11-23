# Evidence — Editor documents and presentation

← [Editor documents and presentation](../editor-documents.md)

How changes to this area were tested, rolled out or migrated. Review and maintenance
background only, not a required read; the guide owns current behavior.

## Protected evidence

The connected delayed-save story protects the operator-approved rule that a delayed
save never replaces a **newer unsaved edit** with the first edit.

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

To change a document-routing decision, begin at `commands.ts`, then the
`OpenDocumentRequest`/`documentRoute` contract. Routing and opened-tab decisions live in
`domain/documents.ts`; the application contract states effects, rejection and refresh
freshness. Direct scenarios need only capabilities and model literals. The Redux adapter
matters only for changed state effects; transport/renderers need no edits. Connected tests
are the integration anchors. Editor and Cockpit share presentation without an import exemption.

Root type and Cockpit edit-window re-exports remain live, explicit
compatibility contracts; they are not abandoned duplicate implementations.

## Contract wording provenance

Separated during T1863 from baseline `b92ab7fc9cc0770c39eef9b30bfae02e2ec280d8`. Original excerpts
retain constraints, reasons, examples, measurements and qualifications, including
obsolete ownership promises. They do not amend the current guide.

### 1. docs/editor-documents.md — Editor documents and presentation (baseline L3)

``````````text
T0998 separates document decisions/IO sequencing from Redux, Monaco and Markdown
presentation. It also fixes the operator-approved pre-existing autosave race where
an older completion replaced newer unsaved keystrokes. Native writes and backend
semantics are unchanged.
``````````

### 2. docs/editor-documents.md — Ownership and API (baseline L10)

``````````text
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
``````````

### 3. docs/editor-documents.md — Ownership and API (baseline L42)

``````````text
The checked inventory declares all public state/selector/UI contracts and an acyclic
feature graph pointing **toward editor**, never editor back into Workspace/Cockpit.
Shared renderer modules carry no feature navigation/IO policy. Exact remaining outer
edges (root store/hooks, preferences, native wrappers, formatting and shared UI) are
listed in `tooling/frontend-ownership.json`; T1003 owns final app/platform/shared
composition, T1002 retains preferences, and T0999 owns the existing Git URL resolver.
No directory-wide dependency exclusion was introduced. A13–A17 rules continue at moved
paths, including shared renderer UI/logic; inward/private/type-import rejection fixtures
exercise the real ESLint configuration.
``````````

### 4. docs/editor-documents.md — Recent positions after frontend reset (T1393) (baseline L96)

``````````text
The bounded recents owner now receives actual cursor/scroll metadata from the active
editor: Monaco events coalesce for 250 ms without reading draft text; the existing
preview/release snapshot event supplies the same small position projection.
Reopening moves the recent entry without erasing its position. A keyed explicit
file mount consumes that position once when no current tab view exists; it does
not follow subsequent recents updates or override a current view snapshot. Paths
still require ordinary file admission. No physical tabs, drafts, selections or
full Monaco snapshots enter the native-lifetime checkpoint. Full app restart
remains blank. See [frontend recovery](frontend-reset-recovery.md).
``````````

### 5. docs/editor-documents.md — Read-only tool log previews (T1185) (baseline L141)

``````````text
Tool-input/output path buttons in Cockpit Session and Debug (formerly AI Trace)
use public `openFile` project opening, shared with the workspace and Sources trees
(T1240). Project paths whose final extension is `.log` (case-insensitive) delegate
to the existing `userOpenLogPreview`; other recognized files retain normal text,
Markdown, image, catalog-checkout and system-app routing, including ordinary-reader
rejections. Recognition preserves the original text and performs no IO, and tool
activation requires the originating workspace to remain selected. Explicit
system-open and non-project artifact/cockpit commands keep their existing behavior.
``````````

### 6. docs/editor-documents.md — Read-only tool log previews (T1185) (baseline L156)

``````````text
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
``````````

### 7. docs/editor-documents.md — Read-only tool log previews (T1185) (baseline L176)

``````````text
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
``````````
