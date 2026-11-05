# Test Factories

Shared factory functions for creating test data. Located in `src/__tests__/factories/`.

Shared render, store, Tauri mock, and DOM setup helpers live in `src/__tests__/test-utils.tsx`. Prefer `createTestStore()`, `renderWithProviders(<Component />, { store })`, `renderHookWithProviders(() => useHook(), { store })`, `installScrollIntoViewMock()`, `installClipboardMock()`, and `installResizeObserverMock()` over repeating local Provider wrappers or DOM global stubs in tests.

## Contribution guide

1. **Extract, don't duplicate.** If two or more test files define the same helper inline, extract it here and update both callers.
2. **Factories accept `Partial<T>` overrides.** All factory functions accept an optional `overrides` argument with partial fields — callers only specify what differs from defaults.
3. **Defaults are "typical," not "empty."** Pick sensible, representative defaults so most callers need zero or one override.
4. **Keep factories pure.** No side effects, no store access, no DOM. They just return plain objects.
5. **Use test utilities for setup.** Component tests should import from `../test-utils` or `./test-utils` when they need a Provider-backed render, Tauri mock, or DOM global mock.

For repeated setup within one suite, prefer a local named builder or a case table
before adding a shared factory. Keep assertion-specific inputs and outcomes at the
call site, return fresh state, and preserve deliberately partial fixtures (for
example the four-reducer navigation store in `tabsThunks.test.ts`). A common
fixture is not evidence that two integration scenarios are interchangeable.

Browser-free suites may use the explicit Node project list in
`tooling/vitest-node-tests.ts` after inspecting their dependency closures. Unlisted
and new files default to jsdom; keep browser storage, hooks, DOM and lifetime
integration there. Do not narrow the shared store or mock a browser dependency
merely to qualify a test for Node. Both projects retain selector-warning failures;
DOM suites retain matchers, canvas support and per-test cleanup.

## Catalog

### Primitive builders vs named scenarios

Use primitive builders (`makeTaskSummary`, `makeEpicSummary`, `makeWorkspaceSummary`, `makeKanbanMetadata`) when the exact object shape is the behavior under test or when a malformed/partial fixture is intentional. Use named scenario helpers when a test needs ordinary Pivan harness state and only a few assertion-specific fields differ.

```ts
import { makePivanWorkspaceWithTasks, makeKanbanTaskScenario } from "./factories";

const workspace = makePivanWorkspaceWithTasks([
  makeKanbanTaskScenario({
    id: "T373",
    slug: "fixture-refactor",
    kanban: { currentLane: "Review/PR", pr: "#10" },
  }),
]);
```

Keep assertion intent visible: override the task status, progress, path, PR/CI fields, or lane that the test asserts. Leave local literals in place for parser/derivation tests where the raw malformed or exact input shape is the point.

### `store.ts`

| Function                           | Returns          | Purpose                                                                                                                                                                                                                |
| ---------------------------------- | ---------------- | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `createTestStore(preloadedState?)` | typed test store | Redux store with the production-equivalent reducer set. Pass `preloadedState` to seed slices before tests. Use this for thunk/selector tests unless the test intentionally proves custom reducer or middleware wiring. |

```ts
import { createTestStore } from "./factories";

const store = createTestStore({ uiPrefs: { cockpitVisible: true } });
```

### `tab.ts`

| Function                          | Returns                                  | Purpose                                            |
| --------------------------------- | ---------------------------------------- | -------------------------------------------------- |
| `makeProjectFileTab(overrides?)`  | `OpenTab`                                | Editable workspace file tab                        |
| `makeTaskArtifactTab(overrides?)` | `OpenTab`                                | Read-only task artifact tab (checklist/plan/trace) |
| `makeLiveCockpitTab(overrides?)`  | `LiveCockpitTab`                         | Singleton live cockpit tab                         |
| `makeGitDiffTab(overrides?)`      | `Extract<OpenTab, { kind: "git-diff" }>` | Git HEAD vs working-tree diff tab                  |
| `makeAgentDiffTab(overrides?)`    | `AgentDiffTab`                           | Per-file agent diff tab from cockpit timeline      |

```ts
import { makeGitDiffTab, makeAgentDiffTab } from "./factories";

const diffTab = makeGitDiffTab({ path: "/src/app.ts" });
const agentTab = makeAgentDiffTab({
  agentDiffEdits: [{ ts: 1000, before: "old", after: "new" }],
});
```

### `turn.ts`

| Function                               | Returns           | Purpose                                               |
| -------------------------------------- | ----------------- | ----------------------------------------------------- |
| `makeEditRecord(ts?, before?, after?)` | `EditRecord`      | Single edit record                                    |
| `makeTurnFile(path, editCount?)`       | `CockpitTurnFile` | Turn file with auto-generated edits                   |
| `makeCockpitTurn(overrides?)`          | `CockpitTurn`     | Cockpit turn with defaults                            |
| `makeTurnWithFiles(names: string[])`   | `CockpitTurn`     | Convenience: turn with 1-edit files from path strings |

```ts
import { makeCockpitTurn, makeTurnWithFiles } from "./factories";

const turn = makeCockpitTurn({ turnId: "custom" });
const turnWithFiles = makeTurnWithFiles(["/a.ts", "/b.ts"]);
```

### Workspace/task/Kanban metadata

| Function                                | Returns                         | Purpose                                                   |
| --------------------------------------- | ------------------------------- | --------------------------------------------------------- |
| `makeWorkspaceSummary(overrides?)`      | `WorkspaceSummary`              | Primitive workspace metadata with explicit epics          |
| `makeEpicSummary(overrides?)`           | `EpicSummary`                   | Primitive epic metadata with explicit tasks               |
| `makeTaskSummary(overrides?)`           | `TaskSummary`                   | Primitive task summary with neutral defaults              |
| `makeTaskInEpic(overrides?, options?)`  | `TaskSummary`                   | Generic task with path derived from an epic id/slug/path  |
| `makePivanTask(overrides?)`             | `TaskSummary`                   | E0007 Pivan task with derived canonical path defaults     |
| `makeNotStartedTask(overrides?)`        | `TaskSummary`                   | E0007 not-started task scenario                           |
| `makeActiveTask(overrides?)`            | `TaskSummary`                   | E0007 active task scenario                                |
| `makeDoneTask(overrides?)`              | `TaskSummary`                   | E0007 done task scenario                                  |
| `makeBlockedTask(overrides?)`           | `TaskSummary`                   | E0007 blocked/running task scenario                       |
| `makePivanEpicWithTasks(tasks, opts?)`  | `EpicSummary`                   | E0007 epic containing the supplied tasks                  |
| `makePivanWorkspaceWithTasks(...)`      | `WorkspaceSummary`              | E0007 workspace containing supplied tasks and extra epics |
| `makeKanbanMetadata(overrides?)`        | `KanbanMetadata`                | Primitive Dispatcher/Kanban metadata defaults             |
| `makeKanbanTaskScenario(input?)`        | `TaskSummary`                   | E0007 task with composed Kanban metadata                  |
| `makeDispatcherKanbanTask(input?)`      | `TaskSummary`                   | Dispatcher-managed Kanban task ready for a run            |
| `makePrTrackedKanbanTaskScenario(...)`  | `{ task, ciMonitorRecord }`     | PR-tracked Kanban task plus matching CI monitor record    |
| `makeTaskCockpitWorkspaceScenario(...)` | `{ summary: WorkspaceSummary }` | Cockpit preloaded workspace summary wrapper               |
| `makeKanbanGuardrail(overrides?)`       | `KanbanGuardrail`               | Guardrail row defaults                                    |
| `makeCiMonitorRecord(overrides?)`       | `CiMonitorRecord`               | Task PR CI monitor state                                  |
| `makeCiMonitorSnapshot(overrides?)`     | `CiMonitorSnapshot`             | Full CI monitor event payload                             |

Use scenario helpers for high-volume workspace/task/Kanban setup. Override only the fields the assertion cares about; keep one-off local literals only when unusual malformed, partial, or exact input is the behavior under test.

### DOM and setup helpers

| Function                            | Purpose                                                        |
| ----------------------------------- | -------------------------------------------------------------- |
| `renderWithProviders(ui, opts)`     | Component render helper with Redux Provider and test store     |
| `renderHookWithProviders(cb, opts)` | Hook render helper with Redux Provider and test store          |
| `installScrollIntoViewMock()`       | Reusable row/focus reveal stub                                 |
| `installClipboardMock()`            | Reusable `navigator.clipboard.writeText` stub for copy actions |
| `installResizeObserverMock()`       | Reusable ResizeObserver stub plus async `triggerResize` helper |

### Workspace-service and Pi-session-shell mocks

Import `createWorkspaceMocks` from `./factories/workspaceMocks` and
`createPiSessionShellMock` from `./factories/piSessionShellMocks` directly (not the
legacy registration-helper barrel). Imports create no module registrations.

Workspace mocks cover file/asset/directory reads, file writes, and opening paths.
Unlike data builders, their unconfigured operations **reject** with the operation
name: no implicit successful reads/writes or IPC. Supply ordinary typed
implementations for the operations your scenario needs. Return fresh arrays/objects
from implementations; caller-owned closure state and external spies are not cloned
or reset by these factories.

The shell defaults to empty tabs, null IDs/active tab, focus counter zero, and opening
enabled. Its action spies are no-ops, opening returns `null`, and closing resolves
`void`. Override only scenario-specific state/actions. State overrides are cloned at
creation and reset; explicit `false`/`null` values are preserved.

Keep Vitest registration explicit and hoisting-safe. A normal top-level import is
not initialized inside `vi.hoisted`; dynamically import the direct factory module in
an **awaited async** hoisted callback instead:

```ts
const workspace = await vi.hoisted(async () => {
  const { createWorkspaceMocks } = await import("./factories/workspaceMocks");
  return createWorkspaceMocks({ readWorkspaceFile: async (path) => `disk:${path}` });
});
const shell = await vi.hoisted(async () => {
  const { createPiSessionShellMock } = await import("./factories/piSessionShellMocks");
  return createPiSessionShellMock({ openPiSession: () => "pi-test" });
});
vi.mock("../services/workspace", async (importOriginal) => ({
  ...(await importOriginal<typeof import("../services/workspace")>()),
  readWorkspaceFile: workspace.mocks.readWorkspaceFile,
}));
vi.mock("../hooks/usePiSessionShell", () => ({
  usePiSessionShell: () => shell.value,
}));
beforeEach(() => {
  workspace.reset();
  shell.reset();
});

// Keep assertion-specific content, failures and session options at the call site.
workspace.mocks.readWorkspaceFile.mockRejectedValueOnce(new Error("read failed"));
expect(shell.value.openPiSession).toHaveBeenCalledWith({ showCockpit: true });
```

`reset()` clears call histories, unused once-results/rejections, and runtime
implementation changes, restoring creation-time implementations via Vitest's
`vi.fn(initialImplementation).mockReset()`. Shell reset also restores its cloned
state. Registered module functions and the shell `value` object retain identity;
nested shell state is replaced. Keep assertions on the factory-owned spies, rather
than passing a shared spy as an implementation. `vi.clearAllMocks()` alone does not
restore behavior or discard once queues.

Register only the exports the consumer previously mocked. Asset-only suites should
return `{ readWorkspaceAssetDataUrl: workspace.mocks.readWorkspaceAssetDataUrl }`,
not spread the entire subset. Keep existing `importOriginal` merges when other real
exports are intentional. Exact/malformed shapes, content loaders, pending reads,
and unrelated parser/component/store/event mocks stay local. The six migrated
Cockpit/Editor/structured-pane suites demonstrate these registration patterns.

### `mocks.ts` (legacy registration helpers)

These older helpers register broader modules and retain their existing behavior.
`mockTauriServices` includes legacy workspace names, not the current service API;
do not use it as a template for new workspace mocks or change unrelated consumers
as part of a factory migration. Prefer the isolated factories above for the two
supported dependency families.

| Function                 | Purpose                                                          |
| ------------------------ | ---------------------------------------------------------------- |
| `mockSharedComponents()` | Mocks EmptyState, TaskProgressBar, MarkdownRenderer, ErrorBanner |
| `mockParsers()`          | Mocks checklist-parser and trace-parser modules                  |
| `mockTauriServices()`    | Mocks workspace, git, Pi session, and harness listener services  |

```ts
import { mockParsers, mockTauriServices } from "./factories/mocks";

// In a test file:
mockParsers();
mockTauriServices();
```

### `task.ts`

See Workspace/task/Kanban metadata above.

### `event.ts`

| Function | Returns | Purpose |
| -------- | ------- | ------- |

### `workspace.ts`

| Function                           | Returns            | Purpose                    |
| ---------------------------------- | ------------------ | -------------------------- |
| `makeWorkspaceSummary(overrides?)` | `WorkspaceSummary` | Workspace metadata summary |
