import { readFileSync } from "node:fs";
import { resolve, relative, dirname } from "node:path";
import { ESLint } from "eslint";
import ts from "typescript";
import { describe, expect, it } from "vitest";
import {
  createOwnerLookup,
  createOwnership,
  productionFiles,
} from "../../tooling/frontend-boundaries.mjs";

const eslint = new ESLint();
const rule = "frontend-boundaries/imports";
const domain = "src/features/kanban/domain/probe.ts";
async function messages(code: string, filePath = domain, ruleId = rule) {
  const [result] = await eslint.lintText(code, { filePath });
  expect(result.messages.filter((message) => message.fatal)).toEqual([]);
  return result.messages.filter((message) => message.ruleId === ruleId);
}

const retiredPublicEntrypoints = [
  "features/kanban/domain/index.ts",
  "features/kanban/index.ts",
  "features/kanban/model/kanbanScheduler.ts",
  "features/session-events/application/index.ts",
  "features/session-launch/application/index.ts",
  "features/session-launch/index.ts",
  "features/session-launch/ui/NewPiSessionModeDialogParts.tsx",
  "features/session-launch/ui/PiSessionShellPresentation.tsx",
  "lib/guidedTaskCreation.ts",
  "lib/newPiSessionModes.ts",
  "store/thunks/guidedTaskCreationThunks.ts",
  "features/cockpit/domain/cockpit.ts",
  "features/cockpit/domain/friction-parser.ts",
  "features/cockpit/domain/taskCockpitShell.ts",
  "features/cockpit/state/cockpitSelectors.ts",
  "features/cockpit/state/sessionsSelectors.ts",
  "features/cockpit/ui/CockpitDiffPane.tsx",
  "features/editor/state/recentsSelectors.ts",
  "features/onboarding/domain/startupReadiness.ts",
  "features/preferences/domain/memorySparkline.ts",
];

describe("real-config resolved feature boundaries", () => {
  it("rejects import-free unowned sources and missing derived targets", async () => {
    for (const file of [
      "src/features/typo/empty.ts",
      "src/features/app/empty.ts",
      "src/unowned.ts",
    ])
      expect((await messages("export const value = 1;", file))[0].message).toContain(
        "source has no frontend owner",
      );
    expect(await messages("export const value = 1;", "src/features/editor/model/new.ts")).toEqual(
      [],
    );
    for (const target of ["./missing-derived", "../ui"])
      expect(
        (await messages(`import '${target}';`, "src/features/editor/model/new.ts"))[0].message,
      ).toContain("target has no frontend owner");
  });

  it.each(retiredPublicEntrypoints)(
    "keeps retired permission %s private under all access forms",
    async (file) => {
      const target = `./${file.replace(/\.tsx?$/, "").replace(/\/index$/, "")}`;
      for (const code of [
        `import * as contract from '${target}';`,
        `import type * as Contract from '${target}';`,
        `export * from '${target}';`,
        `export type * from '${target}';`,
        `const load = () => import('${target}');`,
        `type Contract = typeof import('${target}');`,
        `export * from './features/../${file}';`,
      ]) {
        const result = await messages(code, "src/App.tsx");
        expect(result, code).toHaveLength(1);
        expect(result[0].message).toContain("private");
      }
    },
  );
  it("retains named Start intent and direct feature view/provider composition", async () => {
    for (const code of [
      "import type { KanbanStartHitlGates } from './features/kanban/domain/startIntent';",
      "export * from './features/kanban/ui/KanbanBoardPane';",
      "export * from './features/kanban/ui/KanbanVelocityDialog';",
      "export * from './features/editor/ui/AgentDiffViewer';",
      "export * from './features/git/ui/GitDiffViewer';",
      "export * from './surfaces/PiSessionPanel';",
    ])
      expect(await messages(code, "src/App.tsx")).toEqual([]);
    const cockpit = "src/features/cockpit/ui/TaskCockpitPane.tsx";
    expect(
      await messages("export * from '../../kanban/ui/KanbanTaskDetailContent';", cockpit),
    ).toEqual([]);
    expect(await messages("export * from '../../../surfaces/PiSessionPanel';", cockpit)).toEqual(
      [],
    );
    expect(
      await messages("export * from '../../kanban/model/kanbanScheduler';", cockpit),
    ).toHaveLength(1);
    expect(
      await messages(
        "export * from '../../session-launch/ui/PiSessionShellPresentation';",
        cockpit,
      ),
    ).toHaveLength(1);
  });
  it.each([
    [
      "src/features/preferences/ui/AppSettingsModal.tsx",
      "../../session-launch/hooks/usePiSessionShell",
    ],
    ["src/features/session-events/events/effectsAdapter.ts", "../../editor/commands"],
  ])("rejects unused owner admission from %s", async (file, target) => {
    for (const code of [
      `import type * as Contract from '${target}';`,
      `export * from '${target}';`,
      `const load = () => import('${target}');`,
    ]) {
      const result = await messages(code, file);
      expect(result).toHaveLength(1);
      expect(result[0].message).toContain("undeclared public");
    }
  });
  it("enforces retained app/platform/shared ownership without migration exemptions", async () => {
    for (const file of ["src/services/workspace.ts", "src/sharedComponents.tsx"]) {
      const prefix = file.includes("services/") ? "../" : "./";
      expect(await messages(`export * from '${prefix}features/kanban';`, file)).toHaveLength(1);
    }
    const adapter = "src/features/workspace/ui/CreateEntryModal.tsx";
    expect(await messages("import { store } from '../../../store/store';", adapter)).toHaveLength(
      1,
    );
    expect(await messages("export { store } from '../../../store/store';", adapter)).toHaveLength(
      1,
    );
    expect(
      await messages("import type { RootState } from '../../../store/store';", adapter),
    ).toEqual([]);
    expect(await messages("export * from '../../../hooks/useAppLifecycle';", adapter)).toHaveLength(
      1,
    );
    expect(
      await messages("export * from '../../../app/commands/fileEntryThunks';", adapter),
    ).toEqual([]);
    expect(await messages("export * from './services/window';", "src/App.tsx")).toEqual([]);
    expect(await messages("import './unclassified';", "src/App.tsx")).toHaveLength(1);
    expect(await messages("import './parsers/index';", "src/App.tsx")).toHaveLength(1);
    expect(await messages("const module = import(path);", "src/App.tsx")).toHaveLength(1);
    expect(
      await messages("export * from '../../../shared/diagnostics/preferenceCodec';", domain),
    ).toEqual([]);
  });
  it.each([
    ["export type { RootState }", 0],
    ["export { type RootState }", 0],
    ["export { type RootState as State }", 0],
    ["export { type RootState, type AppDispatch as Dispatch }", 0],
    ["export { type RootState, store }", 1],
    ["export { store, type RootState }", 1],
    ["export { store }", 1],
    ["export {}", 1],
  ])("classifies erased store re-export syntax: %s", async (declaration, expected) => {
    const code = `${declaration} from '../../../store/store';`;
    expect(await messages(code, "src/features/editor/state/probe.ts")).toHaveLength(expected);
    for (const layer of ["domain", "application"]) {
      const result = await messages(code, `src/features/editor/${layer}/probe.ts`);
      expect(result).toHaveLength(1);
      expect(result[0].message).toContain("inward dependency");
    }
  });
  it("keeps all-inline-type re-exports subject to feature privacy", async () => {
    const result = await messages(
      "export { type KanbanEligibilityInput } from '../../kanban/domain/eligibility';",
      "src/features/editor/state/probe.ts",
    );
    expect(result).toHaveLength(1);
    expect(result[0].message).toContain("private");
  });
  it.each(["domain", "application"])(
    "enforces preferences %s effects and capability direction",
    async (layer) => {
      const file = `src/features/preferences/${layer}/probe.ts`;
      for (const code of [
        "export type { MemorySnapshot } from '../../../services/workspace';",
        "export * from '../../../lib/memoryDiagnosticExport';",
        "export * from '../../../lib/uiResponsivenessProfiler';",
        "export * from '../hooks/useWorkspaceDriftCheck';",
        "import type { RootState } from '../../../store/store';",
      ])
        expect(await messages(code, file)).toHaveLength(1);
      expect(await messages("export * from '../../../shared/diagnostics';", file)).toEqual([]);
      expect(
        await messages("export * from '../../../shared/diagnostics/memoryDisplay';", file),
      ).toEqual([]);
      expect(
        await messages("const storage = localStorage;", file, "no-restricted-globals"),
      ).toHaveLength(1);
    },
  );
  it("keeps preferences workflows private and UI native transport guarded", async () => {
    expect(
      await messages(
        "export * from './features/preferences/ui/copyDiagnosticText';",
        "src/App.tsx",
      ),
    ).toHaveLength(1);
    expect(
      await messages("export * from './features/preferences/ui/AboutDialog';", "src/App.tsx"),
    ).toEqual([]);
    expect(
      await messages(
        "import { invoke } from '@tauri-apps/api/core'; invoke('cmd');",
        "src/features/preferences/ui/AboutDialog.tsx",
        "no-raw-tauri-invoke/no-raw-tauri-invoke",
      ),
    ).toHaveLength(1);
  });
  it.each(["domain", "application"])(
    "enforces monitoring %s capability direction",
    async (layer) => {
      const file = `src/features/monitoring/${layer}/probe.ts`;
      for (const code of [
        "export type { CiMonitorSnapshot } from '../../../types';",
        "export * from '../../../services/ciMonitor';",
        "export * from '../state/ciMonitorSlice';",
        "import type { RootState } from '../../../store/store';",
        "export * from '../hooks/useRemoteCiMonitor';",
      ])
        expect(await messages(code, file)).toHaveLength(1);
      expect(await messages("export * from '../../../shared/monitoring';", file)).toEqual([]);
      expect(await messages("export * from '../domain/workspaceCiIndicator';", file)).toEqual([]);
      expect(
        await messages("const timer = Date.now();", file, "no-restricted-globals"),
      ).toHaveLength(1);
    },
  );
  it("keeps monitoring lifecycles private and UI transport guarded", async () => {
    expect(
      await messages(
        "export * from './features/monitoring/application/localMonitor';",
        "src/App.tsx",
      ),
    ).toHaveLength(1);
    expect(
      await messages(
        "export * from './features/monitoring/ui/WorkspaceCiIndicator';",
        "src/App.tsx",
      ),
    ).toEqual([]);
    expect(
      await messages(
        "import { invoke } from '@tauri-apps/api/core'; invoke('cmd');",
        "src/features/monitoring/ui/WorkspaceCiIndicator.tsx",
        "no-raw-tauri-invoke/no-raw-tauri-invoke",
      ),
    ).toHaveLength(1);
  });
  it.each(["domain", "application"])(
    "enforces onboarding %s authority and pure inputs",
    async (layer) => {
      const file = `src/features/onboarding/${layer}/probe.ts`;
      for (const code of [
        "export * from '../../../services/workspace';",
        "export * from '../adapters/setupNative';",
        "export * from '../hooks/useWorkspaceSetupFlow';",
        "export * from '../diagnostics';",
        "export type { WorkspaceSetupState } from '../../../types';",
        "import type { ReactNode } from 'react';",
      ])
        expect(await messages(code, file)).toHaveLength(1);
      expect(await messages("export * from '../domain/workspaceActionGate';", file)).toEqual([]);
      expect(await messages("export * from '../../../shared/onboarding';", file)).toEqual([]);
      expect(
        await messages("const time = Date.now();", file, "no-restricted-globals"),
      ).toHaveLength(1);
    },
  );
  it("exposes onboarding diagnostics without allowing workflow internals or raw UI transport", async () => {
    expect(
      await messages("export * from './features/onboarding/diagnostics';", "src/App.tsx"),
    ).toEqual([]);
    expect(
      await messages(
        "export * from './features/onboarding/application/setupWorkflow';",
        "src/App.tsx",
      ),
    ).toHaveLength(1);
    expect(
      await messages(
        "import { invoke } from '@tauri-apps/api/core'; invoke('cmd');",
        "src/features/onboarding/ui/WorkspaceSetupWizard.tsx",
        "no-raw-tauri-invoke/no-raw-tauri-invoke",
      ),
    ).toHaveLength(1);
  });
  it.each(["domain", "application"])(
    "enforces Git %s capabilities and pure contracts",
    async (layer) => {
      const file = `src/features/git/${layer}/probe.ts`;
      for (const code of [
        "import type { RootState } from '../../../store/store';",
        "export * from '../state/gitSlice';",
        "export * from '../../../services/git';",
        "export * from '../nativeSync';",
        "export * from '../../workspace';",
        "export type { MultiRepoGitStatus } from '../../../types';",
        "import type { ReactNode } from 'react';",
      ])
        expect(await messages(code, file)).toHaveLength(1);
      expect(await messages("export * from '../domain/nativeGitSyncFailurePolicy';", file)).toEqual(
        [],
      );
      expect(
        await messages("export type { MultiRepoGitStatus } from '../../../shared/git';", file),
      ).toEqual([]);
      expect(
        await messages("const time = Date.now();", file, "no-restricted-globals"),
      ).toHaveLength(1);
    },
  );
  it("exposes Git commands without leaking runtime internals and retains relocated lint coverage", async () => {
    const file = "src/features/session-events/events/probe.ts";
    expect(await messages("export * from '../../git/commands';", file)).toEqual([]);
    for (const target of [
      "state/gitThunks",
      "application/statusRuntime",
      "application/syncRuntime",
    ])
      expect(await messages(`export * from '../../git/${target}';`, file)).toHaveLength(1);
    expect(
      await messages(
        "import { invoke } from '@tauri-apps/api/core'; invoke('cmd');",
        "src/features/git/ui/GitImagePreview.tsx",
        "no-raw-tauri-invoke/no-raw-tauri-invoke",
      ),
    ).toHaveLength(1);
    expect(
      await messages(
        "import type { OnMount } from '@monaco-editor/react';",
        "src/features/git/state/gitThunks.ts",
        "no-restricted-imports",
      ),
    ).toHaveLength(1);
    expect(
      await messages(
        "import type { OnMount } from '@monaco-editor/react';",
        "src/app/commands/fileEntryThunks.ts",
        "no-restricted-imports",
      ),
    ).toHaveLength(1);
    expect(
      await messages(
        "import type { ReactNode } from 'react';",
        "src/features/git/nativeSync.ts",
        "no-restricted-imports",
      ),
    ).toHaveLength(1);
  });
  it.each(["domain", "application"])("enforces editor %s inward contracts", async (layer) => {
    const file = `src/features/editor/${layer}/probe.ts`;
    for (const code of [
      "import type { RootState } from '../../../store/store';",
      "export * from '../state/tabsSlice';",
      "export * from '../adapters/documentIO';",
      "import type { OnMount } from '@monaco-editor/react';",
      "import { readWorkspaceFile } from '../../../services/workspace';",
      "export type { OpenTab } from '../../../types';",
      "export * from '../ui/TabEditorPane';",
    ])
      expect(await messages(code, file)).toHaveLength(1);
    expect(await messages("export * from '../domain/documents';", file)).toEqual([]);
    expect(
      await messages("export type { OpenTab } from '../../../shared/editorTabs';", file),
    ).toEqual([]);
    expect(await messages("const now = Date.now();", file, "no-restricted-globals")).toHaveLength(
      1,
    );
  });
  it("exposes editor commands but not IO or application internals to other features", async () => {
    const file = "src/features/workspace/ui/probe.tsx";
    expect(await messages("export * from '../../editor/commands';", file)).toEqual([]);
    for (const target of ["state/tabsThunks", "adapters/documentIO", "application/documents"])
      expect(await messages(`export * from '../../editor/${target}';`, file)).toHaveLength(1);
    expect(
      await messages(
        "import { invoke } from '@tauri-apps/api/core'; invoke('cmd');",
        "src/features/editor/ui/TabEditorPane.tsx",
        "no-raw-tauri-invoke/no-raw-tauri-invoke",
      ),
    ).toHaveLength(1);
    expect(
      await messages(
        "import type { OnMount } from '@monaco-editor/react';",
        "src/features/editor/state/tabsSlice.ts",
        "no-restricted-imports",
      ),
    ).toHaveLength(1);
  });
  it("retains transport/component/pure-logic guards on shared renderer paths", async () => {
    expect(
      await messages(
        "import { invoke } from '@tauri-apps/api/core'; invoke('cmd');",
        "src/shared/ui/ReadOnlyDiffViewer.tsx",
        "no-raw-tauri-invoke/no-raw-tauri-invoke",
      ),
    ).toHaveLength(1);
    expect(
      await messages(
        "export function helper() {}",
        "src/shared/ui/DiffTable.tsx",
        "no-component-export/no-component-export",
      ),
    ).toHaveLength(1);
    expect(
      await messages(
        "import type { ReactNode } from 'react';",
        "src/shared/rendering/diffRows.ts",
        "no-restricted-imports",
      ),
    ).toHaveLength(1);
    expect(
      await messages(
        "export function DiffTable() { return <div />; }",
        "src/shared/ui/DiffTable.tsx",
        "no-component-export/no-component-export",
      ),
    ).toEqual([]);
  });
  it.each(["domain", "application"])(
    "enforces workspace %s inward and valid policy contracts",
    async (layer) => {
      const file = `src/features/workspace/${layer}/probe.ts`;
      for (const code of [
        "import type { RootState } from '../../../store/store';",
        "export * from '../state/workspaceThunks';",
        "export type { OpenTab } from '../../../types';",
        "export * from '../../../services/fileWatcher';",
        "import type { ReactNode } from 'react';",
      ])
        expect(await messages(code, file)).toHaveLength(1);
      expect(await messages("export * from '../domain/fileWatcherRoutes';", file)).toEqual([]);
      expect(await messages("export * from '../domain/sourceCapabilities';", file)).toEqual([]);
      expect(await messages("const now = Date.now();", file, "no-restricted-globals")).toHaveLength(
        1,
      );
    },
  );
  it("exposes workspace refresh commands without exposing source mutation internals", async () => {
    const file = "src/features/git/ui/probe.tsx";
    expect(await messages("export * from '../../workspace';", file)).toEqual([]);
    expect(
      await messages("export * from '../../workspace/state/workspaceThunks';", file),
    ).toHaveLength(1);
    expect(
      await messages("export * from '../../workspace/state/sourceBrowserThunks';", file),
    ).toHaveLength(1);
    const eventFile = "src/app/events/fileWatcher.ts";
    const guard = "no-harness-ui-dispatch/no-harness-ui-dispatch";
    expect(await messages("dispatch(userTabActivated('x'));", eventFile, guard)).toHaveLength(1);
    expect(await messages("dispatch(summaryRefreshed({}));", eventFile, guard)).toEqual([]);
    expect(
      await messages(
        "import { invoke } from '@tauri-apps/api/core'; invoke('cmd');",
        "src/features/workspace/ui/SourcesTreePanel.tsx",
        "no-raw-tauri-invoke/no-raw-tauri-invoke",
      ),
    ).toHaveLength(1);
    expect(
      await messages(
        "import type { ReactNode } from 'react';",
        "src/features/workspace/model/project-tree.ts",
        "no-restricted-imports",
      ),
    ).toHaveLength(1);
  });
  it.each(["domain", "application"])(
    "enforces Cockpit %s imports and effect-free valid controls",
    async (layer) => {
      const file = `src/features/cockpit/${layer}/probe.ts`;
      for (const code of [
        "import type { RootState } from '../../../store/store';",
        "export * from '../state/cockpitSelectors';",
        "export type { SessionState } from '../../../store/slices/sessionsSlice';",
        "export * from '../ui/StructuredChecklistPane';",
        "import { readWorkspaceFile } from '../../../services/workspace';",
        "import type { ReactNode } from 'react';",
        "export * from '../../session-interaction/state/piRpcSlice';",
      ])
        expect(await messages(code, file)).toHaveLength(1);
      expect(await messages("export * from '../domain/artifactProjection';", file)).toEqual([]);
      expect(
        await messages(
          "export type { CockpitSessionFile } from '../../../shared/cockpitFacts';",
          file,
        ),
      ).toEqual([]);
      expect(await messages("const now = Date.now();", file, "no-restricted-globals")).toHaveLength(
        1,
      );
    },
  );
  it("keeps Cockpit private modules private and shared artifact renderers available", async () => {
    const file = "src/features/editor/ui/MarkdownPreviewPane.tsx";
    expect(
      await messages("export * from '../../cockpit/hooks/useCockpitCommands';", file),
    ).toHaveLength(1);
    expect(
      await messages("export * from '../../../shared/ui/StructuredChecklistPane';", file),
    ).toEqual([]);
    expect(await messages("export * from '../../../shared/ui/StructuredTracePane';", file)).toEqual(
      [],
    );
    expect(
      await messages(
        "import { invoke } from '@tauri-apps/api/core'; invoke('cmd');",
        "src/features/cockpit/ui/TaskCockpitPane.tsx",
        "no-raw-tauri-invoke/no-raw-tauri-invoke",
      ),
    ).toHaveLength(1);
    expect(
      await messages(
        "import type { ReactNode } from 'react';",
        "src/features/cockpit/model/cockpitWidgetAnalysisPrompt.ts",
        "no-restricted-imports",
      ),
    ).toHaveLength(1);
  });
  it("retains facts-only rejection and valid control in the Cockpit effect composition", async () => {
    const file = "src/store/thunks/harnessThunks.ts";
    const guard = "no-harness-ui-dispatch/no-harness-ui-dispatch";
    expect(
      await messages(
        "import { userLiveSessionChanged } from '../slices/harnessSlice'; dispatch(userLiveSessionChanged(1));",
        file,
        guard,
      ),
    ).toHaveLength(1);
    expect(
      await messages(
        "import { cockpitContentLoaded } from '../slices/sessionsSlice'; dispatch(cockpitContentLoaded({}));",
        file,
        guard,
      ),
    ).toEqual([]);
  });
  it("enforces the migrated Kanban workflow, model, event and UI boundaries", async () => {
    const application = "src/features/kanban/application/probe.ts";
    for (const code of [
      "import type { RootState } from '../../../store/store';",
      "export * from '../state/kanbanThunks';",
      "export type { KanbanCard } from '../model/kanbanBoard';",
      "import { kanbanStartClaim } from '../../../services/taskReady';",
      "import React from 'react';",
    ])
      expect(await messages(code, application)).toHaveLength(1);
    expect(
      await messages("export type { KanbanTask } from '../domain/runContract';", application),
    ).toEqual([]);
    expect(
      await messages("export type { KanbanMetadata } from '../../../shared/kanban';", application),
    ).toEqual([]);
    expect(
      await messages(
        "export * from '../../kanban/application/runWorkflows';",
        "src/features/editor/ui/probe.ts",
      ),
    ).toHaveLength(1);
    expect(
      await messages(
        "import type { ReactNode } from 'react';",
        "src/features/kanban/model/kanbanBoard.ts",
        "no-restricted-imports",
      ),
    ).toHaveLength(1);
    expect(
      await messages(
        "import { invoke } from '@tauri-apps/api/core'; invoke('cmd');",
        "src/features/kanban/ui/KanbanBoardPane.tsx",
        "no-raw-tauri-invoke/no-raw-tauri-invoke",
      ),
    ).toHaveLength(1);
    for (const name of [
      "taskReadyThunks",
      "taskStartThunks",
      "taskSuccessorThunks",
      "useTaskSuccessors",
    ]) {
      const file = `src/features/kanban/events/${name}.ts`;
      expect(
        await messages(
          "import { userLiveSessionChanged } from '../../../store/slices/harnessSlice'; dispatch(userLiveSessionChanged(12));",
          file,
          "no-harness-ui-dispatch/no-harness-ui-dispatch",
        ),
      ).toHaveLength(1);
      expect(
        await messages(
          "import { piRpcSessionRegistered } from '../../../store/slices/harnessSlice'; dispatch(piRpcSessionRegistered({}));",
          file,
          "no-harness-ui-dispatch/no-harness-ui-dispatch",
        ),
      ).toEqual([]);
    }
  });
  it.each(["domain", "application"])(
    "enforces interaction %s inward contracts and valid controls",
    async (layer) => {
      const file = `src/features/session-interaction/${layer}/probe.ts`;
      for (const code of [
        "import type { RootState } from '../../../store/store';",
        "export * from '../state/piRpcSlice';",
        "export type { PiAuthProviderOption } from '../adapters/piAuth';",
        "export * from '../ui/PiHarnessPanel';",
        "import type { ReactNode } from 'react';",
        "export * from '../../session-launch/application';",
      ])
        expect(await messages(code, file)).toHaveLength(1);
      expect(await messages("export * from '../domain/questionnaire';", file)).toEqual([]);
      expect(
        await messages(
          "import type { PiRpcActivityEntry } from '../../../shared/piActivity';",
          file,
        ),
      ).toEqual([]);
      expect(await messages("const now = Date.now();", file, "no-restricted-globals")).toHaveLength(
        1,
      );
    },
  );
  it("preserves moved interaction transport/store/helper restrictions and private rejection", async () => {
    expect(
      await messages(
        "import { invoke } from '@tauri-apps/api/core'; invoke('cmd');",
        "src/features/session-interaction/ui/PiHarnessPanel.tsx",
        "no-raw-tauri-invoke/no-raw-tauri-invoke",
      ),
    ).toHaveLength(1);
    expect(
      await messages(
        "import type { RefObject } from 'react';",
        "src/features/session-interaction/state/piRpcSlice.ts",
        "no-restricted-imports",
      ),
    ).toHaveLength(1);
    expect(
      await messages(
        "import type { ReactNode } from 'react';",
        "src/features/session-interaction/domain/questionnaire.ts",
        "no-restricted-imports",
      ),
    ).toHaveLength(1);
    expect(
      await messages(
        "export * from '../../session-interaction/application/liveAuth';",
        "src/features/editor/ui/probe.tsx",
      ),
    ).toHaveLength(1);
    expect(
      await messages(
        "const text = 'valid';",
        "src/features/session-interaction/domain/questionnaire.ts",
        "no-restricted-imports",
      ),
    ).toEqual([]);
  });
  it.each(["domain", "application"])(
    "enforces launch %s imports with valid inward controls",
    async (layer) => {
      const file = `src/features/session-launch/${layer}/probe.ts`;
      for (const code of [
        "import type { RootState } from '../../../store/store';",
        "export * from '../adapters/sessionNaming';",
        "export * from '../ui/NewPiSessionModeDialog';",
        "import type { PiRpcShellContext } from '../../../services/piRpc';",
        "import { invoke } from '@tauri-apps/api/core';",
        "import type { ReactNode } from 'react';",
        "export * from '../../session-events/application';",
      ])
        expect(await messages(code, file)).toHaveLength(1);
      expect(await messages("export * from '../domain/shellModel';", file)).toEqual([]);
      expect(
        await messages("import type { PiResumeSessionSummary } from '../../../types/piRpc';", file),
      ).toEqual([]);
    },
  );
  it.each(["domain", "application"])(
    "enforces session %s imports including type and barrel escapes",
    async (layer) => {
      const file = `src/features/session-events/${layer}/probe.ts`;
      for (const code of [
        "import type { AppDispatch } from '../../../store/store';",
        "export * from '../../../hooks/usePiRpcEvents';",
        "export type { PiRpcEventSetters } from '../events/presentationAdapter';",
        "import { invoke } from '@tauri-apps/api/core';",
        "import type { MutableRefObject } from 'react';",
        "export * from '../../kanban';",
      ])
        expect(await messages(code, file)).toHaveLength(1);
      expect(
        await messages("import type { PiRpcTextPayload } from '../../../types/piRpc';", file),
      ).toEqual([]);
      expect(await messages("import { compactionLabel } from '../domain/routing';", file)).toEqual(
        [],
      );
    },
  );
  it("retains moved launch helper React and naming view-handle restrictions", async () => {
    for (const name of ["defaultModel", "defaultThinking"]) {
      const file = `src/features/session-launch/adapters/${name}.ts`;
      expect(
        await messages("import type { ReactNode } from 'react';", file, "no-restricted-imports"),
      ).toHaveLength(1);
      expect(await messages("const label = 'valid';", file, "no-restricted-imports")).toEqual([]);
    }
    const naming = "src/features/session-launch/adapters/sessionNaming.ts";
    expect(
      await messages("import type { RefObject } from 'react';", naming, "no-restricted-imports"),
    ).toHaveLength(1);
    expect(await messages("const name = 'valid';", naming, "no-restricted-imports")).toEqual([]);
  });
  it("rejects new legacy edges at the session adapter and private entrypoints at foreign owners", async () => {
    expect(
      await messages(
        "import { userTaskOpened } from '../../../store/slices/selectionSlice';",
        "src/features/session-events/events/probe.ts",
      ),
    ).toHaveLength(1);
    expect(
      await messages(
        "export * from '../../session-events/application/router';",
        "src/features/editor/ui/probe.ts",
      ),
    ).toHaveLength(1);
    expect(await messages("export * from './features/session-events';", "src/App.tsx")).toEqual([]);
    expect(
      await messages("const now = Date.now();", "src/types/piRpc.ts", "no-restricted-globals"),
    ).toHaveLength(1);
  });
  it.each([
    "import type { RootState } from '../../../store/store';",
    "export type { TaskSummary } from '../../../types';",
    "export * from '../../../lib/kanbanScheduler';",
    "import { deriveSingleCardDispatcherEligibility } from '../index';",
    "import type { RootState } from './nested/../../../../store/store';",
    "type State = import('../../../store/store').RootState;",
    "const load = () => import('../../../store/store');",
    "import state = require('../../../store/store');",
    "const state = require('../../../store/store');",
    "import React from 'react';",
    "export * from 'react-redux';",
    "import { invoke } from '@tauri-apps/api/core';",
    "import fixture from '../../../__tests__/factories';",
    "import extension from '../../../piExtensions/pivanToolBoundaryGuard';",
    "import value from './missing';",
  ])("rejects inward bypass: %s", async (code) => {
    expect(await messages(code)).toHaveLength(1);
  });
  it.each([
    "import { evaluateDispatcherEligibility } from './eligibility';",
    "export type { KanbanEligibilityInput } from './eligibility.ts';",
    "export * from './nested/../eligibility';",
    "import { isTaskCreationFinalized } from '../../../shared/taskCreation';",
  ])("allows resolved pure collaborators: %s", async (code) => {
    expect(await messages(code)).toHaveLength(0);
  });
  it("rejects computed lazy imports in migrated modules", async () => {
    expect(await messages("const load = (path: string) => import(path);")).toHaveLength(1);
  });
  it("rejects cross-feature private access even through normalized type re-exports", async () => {
    const result = await messages(
      "export type { KanbanEligibilityInput } from '../../kanban/domain/./eligibility';",
      "src/features/editor/ui/probe.ts",
    );
    expect(result[0].message).toContain("cross-feature private");
  });
  it("requires explicit public dependencies rather than allowing arbitrary feature cycles", async () => {
    expect(
      (
        await messages(
          "export * from '../../kanban/domain/startIntent';",
          "src/features/onboarding/ui/probe.ts",
        )
      )[0].message,
    ).toContain("undeclared public");
  });
  it("permits own public entrypoints and app composition, not legacy private shortcuts", async () => {
    expect(
      await messages(
        "import { deriveSingleCardDispatcherEligibility } from '../index';",
        "src/features/kanban/ui/KanbanCardView.tsx",
      ),
    ).toEqual([]);
    expect(
      await messages(
        "import type { KanbanStartHitlGates } from './features/kanban/domain/startIntent';",
        "src/App.tsx",
      ),
    ).toEqual([]);
    expect(
      await messages(
        "import { evaluateDispatcherEligibility } from './features/kanban/domain/eligibility';",
        "src/App.tsx",
      ),
    ).toHaveLength(1);
    expect(
      await messages(
        "import { formatError } from '../../../lib/format';",
        "src/features/kanban/ui/probe.ts",
      ),
    ).toEqual([]);
  });
  it("uses permanent public and shared APIs without private cross-owner shortcuts", async () => {
    expect(
      await messages(
        "import { piSessionStatusClass } from '../../session-launch/domain/shellModel';",
        "src/features/kanban/ui/KanbanCardView.tsx",
      ),
    ).toEqual([]);
    expect(await messages("import { relativeTime } from '../utils';", "src/lib/format.ts")).toEqual(
      [],
    );
    expect(
      await messages(
        "import { workspaceLoaded } from '../features/workspace/state/workspaceSlice';",
        "src/features/kanban/model/kanbanScheduler.ts",
      ),
    ).toHaveLength(1);
  });
  it("limits model runtime imports to own domain/model and shared pure logic", async () => {
    const model = "src/features/kanban/model/probe.ts";
    for (const target of [
      "../state/kanbanThunks",
      "../ui/KanbanBoardPane",
      "../prompts/kanbanDispatcherPrompt",
      "../../../services/sourceBrowser",
      "../../../store/store",
      "../../../lib/pivanStorage",
      "../../git/domain/gitInventory",
      "echarts",
    ])
      expect(await messages(`import '${target}';`, model), target).toHaveLength(1);
    for (const target of [
      "../domain/eligibility",
      "./kanbanBoard",
      "../../../lib/piSessionName",
      "../../../parsers/status-helpers",
      "../../../lib/workspacePromptRenderer",
    ])
      expect(await messages(`import '${target}';`, model), target).toEqual([]);
    for (const target of [
      "../../../services/sourceBrowser",
      "../../git/domain/gitInventory",
      "echarts",
    ])
      expect(await messages(`import type {} from '${target}';`, model), target).toEqual([]);
  });
  it("keeps domain/application from importing model and bans model effects but not Date", async () => {
    expect(
      await messages("import '../model/kanbanBoard';", "src/features/kanban/application/probe.ts"),
    ).toHaveLength(1);
    const model = "src/features/kanban/model/probe.ts";
    for (const name of ["fetch", "window"])
      expect(
        await messages(`const effect = ${name};`, model, "no-restricted-globals"),
      ).toHaveLength(1);
    expect(await messages("const now = Date.now();", model, "no-restricted-globals")).toEqual([]);
  });
  it.each(["window", "document", "localStorage", "fetch", "setTimeout", "globalThis", "Date"])(
    "rejects ambient effect %s in pure policy",
    async (name) => {
      expect(
        await messages(`const effect = ${name};`, domain, "no-restricted-globals"),
      ).toHaveLength(1);
    },
  );
  it("retains relocated effect, store, event and transport restrictions with valid controls", async () => {
    expect(
      await messages(
        "import { useEffect } from 'react'; useEffect(() => dispatch(userOpened()), []);",
        "src/features/kanban/ui/probe.tsx",
        "no-user-action-in-effect/no-user-dispatch-in-effect",
      ),
    ).toHaveLength(1);
    expect(
      await messages(
        "import type { TreeApi } from 'react-arborist';",
        "src/features/kanban/state/probe.ts",
        "no-restricted-imports",
      ),
    ).toHaveLength(1);
    expect(
      await messages(
        "dispatch(userOpened());",
        "src/features/kanban/events/probe.ts",
        "no-harness-ui-dispatch/no-harness-ui-dispatch",
      ),
    ).toHaveLength(1);
    expect(
      await messages(
        "dispatch(taskUpdated());",
        "src/features/kanban/events/probe.ts",
        "no-harness-ui-dispatch/no-harness-ui-dispatch",
      ),
    ).toHaveLength(0);
    expect(
      await messages(
        "import { invoke } from '@tauri-apps/api/core'; invoke('cmd');",
        "src/features/kanban/ui/probe.tsx",
        "no-raw-tauri-invoke/no-raw-tauri-invoke",
      ),
    ).toHaveLength(1);
    expect(
      await messages(
        "const view = <div />;",
        "src/features/kanban/domain/probe.tsx",
        "no-restricted-syntax",
      ),
    ).toHaveLength(1);
    expect(
      await messages("import { useState } from 'react';", "src/features/kanban/ui/probe.tsx"),
    ).toHaveLength(0);
  });
});

type Inventory = {
  owners: Record<string, { task: string; responsibility: string; files: string[] }>;
  publicEntrypoints: Record<string, string[]>;
  publicDependencies: Record<string, string[]>;
  pureShared: string[];
  appEntrypoints: string[];
  stateTypeEntrypoints: string[];
};
const inventory: Inventory = JSON.parse(readFileSync("tooling/frontend-ownership.json", "utf8"));
const files = productionFiles("src");
const ownership = createOwnership(inventory.owners, files);

it("derives all file kinds only in declared features and retains outside assignments", () => {
  const owners = {
    editor: { files: ["src/components/EditorAdapter.tsx"] },
    app: { files: ["src/App.tsx"] },
    platform: { files: [] },
    shared: { files: [] },
  };
  const featureFiles = ["new.ts", "view.tsx", "style.css", "asset.svg", "ambient.d.ts"].map(
    (file) => `src/features/editor/${file}`,
  );
  const actual = createOwnership(owners, [
    ...featureFiles,
    "src/components/EditorAdapter.tsx",
    "src/App.tsx",
  ]);
  for (const file of featureFiles) expect(actual.get(file)).toBe("editor");
  expect(actual.get("src/components/EditorAdapter.tsx")).toBe("editor");
  const lookup = createOwnerLookup(owners);
  for (const name of ["typo", "app", "shared", "platform"])
    expect(lookup(`src/features/${name}/empty.ts`)).toBeUndefined();
  for (const file of ["src/features/typo/empty.ts", "src/unowned.css"])
    expect(() => createOwnership(owners, [...actual.keys(), file])).toThrow("no frontend owner");
  expect(() => createOwnership(owners, featureFiles)).toThrow("stale explicit ownership");
  for (const assignment of [
    { ...owners, app: { files: ["src/components/EditorAdapter.tsx"] } },
    {
      ...owners,
      editor: { files: ["src/components/EditorAdapter.tsx", "src/components/EditorAdapter.tsx"] },
    },
  ])
    expect(() => createOwnerLookup(assignment)).toThrow("duplicate explicit ownership");
  for (const owner of ["editor", "app"])
    expect(() =>
      createOwnerLookup({ ...owners, [owner]: { files: ["src/features/editor/new.ts"] } }),
    ).toThrow("feature ownership must be folder-derived");
});
const config = ts.readConfigFile("tsconfig.json", ts.sys.readFile);
if (config.error) throw new Error(ts.flattenDiagnosticMessageText(config.error.messageText, "\n"));
const options = ts.parseJsonConfigFileContent(config.config, ts.sys, process.cwd()).options;
function resolvedImports(file: string) {
  const text = readFileSync(file, "utf8");
  const specifiers = file.endsWith(".css")
    ? [...text.matchAll(/@import\s+["']([^"']+)["']/g)].map((match) => match[1])
    : ts.preProcessFile(text, true, true).importedFiles.map((entry) => entry.fileName);
  return specifiers.flatMap((specifier) => {
    const resolved = ts.resolveModuleName(specifier, resolve(file), options, ts.sys).resolvedModule;
    if (resolved && !resolved.isExternalLibraryImport)
      return [relative(process.cwd(), resolved.resolvedFileName)];
    return specifier.startsWith(".")
      ? [relative(process.cwd(), resolve(dirname(file), specifier.replace(/\?(raw|url)$/, "")))]
      : [];
  });
}

it("owns every browser production module, style, asset and ambient type exactly once", () => {
  expect([...ownership.keys()].sort()).toEqual([...files].sort());
  expect(new Set(files).size).toBe(files.length);
  for (const file of files) expect(ownership.get(file), file).toBeDefined();
  for (const owner of Object.values(inventory.owners))
    for (const file of owner.files) expect(file).not.toMatch(/^src\/features\//);
  for (const owner of Object.values(inventory.owners)) {
    expect(owner.task).toMatch(/^T\d{4}$/);
    expect(owner.responsibility.length).toBeGreaterThan(0);
  }
});
it("has no migration exemptions and registers only owned app/type contracts", () => {
  expect(inventory).not.toHaveProperty("legacyEdges");
  for (const file of [...inventory.appEntrypoints, ...inventory.stateTypeEntrypoints]) {
    expect(ownership.get(file), file).toBe("app");
    expect(files).toContain(file);
  }
  expect(files).not.toContain("src/parsers/index.ts");
});
it("admits only public entrypoints with an actual foreign production consumer", () => {
  const consumers = new Map<string, string[]>();
  for (const file of files.filter((file) => /\.(tsx?|css)$/.test(file))) {
    for (const target of resolvedImports(file)) {
      if (ownership.get(file) !== ownership.get(target)) {
        consumers.set(target, [...(consumers.get(target) ?? []), file]);
      }
    }
  }
  for (const [owner, entries] of Object.entries(inventory.publicEntrypoints)) {
    expect(new Set(entries).size, owner).toBe(entries.length);
    for (const entry of entries) {
      expect(ownership.get(entry), entry).toBe(owner);
      expect(
        consumers.get(entry)?.length ?? 0,
        `Unused public permission: ${entry}`,
      ).toBeGreaterThan(0);
    }
  }
});

it("matches declared feature dependencies to the actual resolved production graph", () => {
  const actual = new Map(
    Object.keys(inventory.publicDependencies).map((owner) => [owner, new Set<string>()]),
  );
  for (const file of files.filter((file) => /\.(tsx?|css)$/.test(file))) {
    const owner = ownership.get(file)!;
    for (const target of resolvedImports(file)) {
      const targetOwner = ownership.get(target)!;
      if (owner !== targetOwner && actual.has(targetOwner)) actual.get(owner)?.add(targetOwner);
    }
  }
  for (const [owner, dependencies] of actual) {
    expect([...dependencies].sort(), owner).toEqual(
      [...inventory.publicDependencies[owner]].sort(),
    );
  }
});

it("checks CSS ownership edges and public feature graph acyclicity", () => {
  for (const file of files.filter((file) => file.endsWith(".css"))) {
    for (const target of resolvedImports(file)) {
      expect(files).toContain(target);
      if (
        ownership.get(file) !== "app" &&
        ownership.get(file) !== ownership.get(target) &&
        ownership.get(target) !== "shared"
      ) {
        throw new Error(`Unapproved CSS ownership edge: ${file} -> ${target}`);
      }
    }
  }
  function visit(owner: string, ancestors: string[]) {
    expect(
      ancestors,
      `public dependency cycle: ${ancestors.join(" -> ")} -> ${owner}`,
    ).not.toContain(owner);
    expect(inventory.owners[owner]).toBeDefined();
    for (const target of inventory.publicDependencies[owner] ?? [])
      visit(target, [...ancestors, owner]);
  }
  for (const owner of Object.keys(inventory.publicDependencies)) visit(owner, []);
  for (const entries of Object.values(inventory.publicEntrypoints))
    for (const file of entries) expect(files).toContain(file);
  for (const file of inventory.pureShared) expect(files).toContain(file);
});
