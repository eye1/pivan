# Evidence — Frontend app composition (T1003)

← [Frontend app composition (T1003)](../frontend-app-composition.md)

How changes to this area were tested, rolled out or migrated. Review and maintenance
background only, not a required read; the guide owns current behavior.

## Editor composition responsibilities (T1018) — Connected evidence and change-impact probes

At `419f94c9`, the protected baseline passed 10 suites / 278 tests. The extended
`appComposition.test.tsx` passes against both original and extracted EditorArea:
real App/store/provider/portal, toolbar/filter/velocity, confirmation/cancel,
removed-task/empty-board state, artifact navigation, edit window/total selection,
Git preview/refresh identity, draft/selection continuity and teardown. Only native
invoke/listen/window/dialog boundaries are replaced. Git reads use production
adapters; no extracted collaborator is mocked. These simulated session facts are
not native launch or durable filesystem proof. `editorDiffPresentation.test.tsx`
adds real-renderer empty/loading/image/fallback/stale/Pi-tool hunk cases with no
store or session setup. Existing focused tests remain supplemental and unchanged.

- **Diff presentation:** before, read/edit the mixed 827-line shell, with Kanban,
  launch and monitoring dependencies, plus shared rendering. After, presentation
  changes require the corresponding Git/editor view and its focused contract test;
  shared renderer/pagination remain relevant only when that behavior changes.
  There are no unrelated feature edges in either view. Cost: two explicit feature
  view imports and one preview prop; shell input/selection changes still need shell
  inspection. This is separation of change context, not merely reduced line count.
- **Toolbar/artifact navigation:** before, inspect shell diff rendering and all
  shell selectors to trace a board action. After, `app/EditorKanban.tsx` names the
  real board/editor/workspace APIs; the hook is needed only for visibility/lifetime
  changes. Toolbar markup or artifact-command changes require no diff internals.
  Cost: one board adapter boundary, three callback props and the small state hook;
  full connected confidence still needs real App/native fixtures. Cross-surface
  shortcut/provider changes deliberately remain shell work. No universal controller
  or pass-through hook was introduced.

## Evidence and limits

Baseline at `a54a0c7`: all 3,868 frontend tests passed, including a new real-App
settings/cancel/stale-result/teardown anchor. Existing feature anchors remain, with
no expected outcome changed to fit the refactor. Mock routes follow moved modules;
the unused panel-resize parser mock was removed because production already uses the
real format helper.

`appComposition.test.tsx` uses production App, features, reducers, selectors,
providers and portals. Only native invoke/listen/window/dialog capabilities are
replaced. The connected story opens a document, registers a simulated connected
session, selects it through the UI, retains an unsent draft across Cockpit/Kanban,
changes a preference, cancels reset, rejects an old workspace response, and disposes
subscriptions. Simulated session facts are not a native launch; simulated storage
is not disk/restart evidence. Existing feature workflow and native-adapter contract
suites complement this story. Disposable dev-app smoke separately checks real native
connections and representative surfaces without provider/task launch or reset.

Boundary fixtures reject shared/platform-to-feature imports, private feature imports,
store value imports, inward framework leaks, computed loading, unclassified targets
and the retired parser path. Complete inventory equality rejects an unclassified new
browser file even when it has no imports. Resolution now reads the real
`tsconfig.json` and fails on a missing config instead of silently using defaults.
These are static import checks, not arbitrary effect/dataflow or native-integrity proof.

## Change-impact probes

- **App-wide subscription:** before, readers had to inspect App plus legacy hooks,
  service assignments and 145 per-source migration records to determine admission.
  Now App identifies the lifecycle owner, native services have one platform rule,
  and the actual graph/connected test establish wiring and teardown. No new wrapper
  or unrelated feature edit is needed for a composition-only subscription.
- **Pilot eligibility rejection:** still start at `features/kanban/domain/index.ts`
  and its TaskSummary adapter. No app or unrelated feature reads/edits are required;
  original connected eligibility/cancel expectations and direct input cases remain.
- **Diagnostic export field:** start at `shared/diagnostics/memoryDiagnosticExport.ts`;
  explicit inputs identify whether an About or dev-bridge sampler must change.
  Moving this genuinely shared projection eliminates reverse feature ownership,
  not the useful capability seam introduced by T1002. Direct projection tests need
  values only; the connected UI test remains. Sampling order and native authority
  are not falsely unified.

No runtime performance or line-count improvement is claimed. Rollback is a source
revert/compatible forward fix; there is no data migration or release operation.
