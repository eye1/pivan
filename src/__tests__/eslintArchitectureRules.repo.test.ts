import { assert, describe, expect, it } from "vitest";
import { createVirtualPathEslint } from "./virtualEslint";

const eslint = createVirtualPathEslint();
const effectRule = "no-user-action-in-effect/no-user-dispatch-in-effect";
const harnessRule = "no-harness-ui-dispatch/no-harness-ui-dispatch";
const appRule = "no-app-tsx-prop-relay/no-app-tsx-prop-relay";
const exportRule = "no-component-export/no-component-export";
const imports = `
import React, { useEffect } from "react";
import { useAppDispatch } from "../store/hooks";
import { userCockpitShown, sessionUpdated } from "../store/actions";
`;

async function findings(code: string, filePath: string, ruleId: string) {
  const [result] = await eslint.lintText(code, { filePath });
  expect(result.messages.filter((message) => message.fatal)).toEqual([]);
  return result.messages.filter((message) => message.ruleId === ruleId);
}

describe("frontend test type enforcement", () => {
  const rule = "frontend-test-types/no-rendering";

  it.each([
    ["rules", "import '@testing-library/react';"],
    ["flow", "import('../test-utils.tsx');"],
    ["repo", "import { createRoot } from 'react-dom/client'; void createRoot;"],
    ["rules", "render(null);"],
    ["flow", "helpers['renderHook'](() => 1);"],
  ])("rejects rendering in %s tests: %s", async (type, code) => {
    expect(await findings(code, `src/__tests__/nested/probe.${type}.test.ts`, rule)).toEqual([
      expect.objectContaining({ severity: 2, message: expect.stringContaining(`${type} tests`) }),
    ]);
  });

  it.each(["ui", "journey", "component"])("does not ban rendering in %s suites", async (type) => {
    const code = "import { render } from '@testing-library/react'; render(null);";
    expect(await findings(code, `src/__tests__/probe.${type}.test.tsx`, rule)).toEqual([]);
  });
});

describe("Pi extension test imports", () => {
  const rule = "no-restricted-imports";
  it.each([
    ["src/piExtensions/probe.ts", "../__tests__/helper", 1],
    ["src/piExtensions/nested/probe.mjs", "../../__tests__", 1],
    ["src/piExtensions/probe.mjs", "@/__tests__/helper", 1],
    ["src/piExtensions/probe.ts", "src/__tests__/helper", 1],
    ["src/piExtensions/probe.mjs", "./toolBoundaryPolicy", 0],
    ["src/__tests__/probe.repo.test.ts", "../__tests__/helper", 0],
  ] as const)("lints %s importing %s", async (filePath, specifier, count) => {
    const code = `import '${specifier}';`;
    expect(await findings(code, filePath, rule)).toHaveLength(count);
  });
});

const intentNames = [
  "tabActivated",
  "tabClosed",
  "editorOpened",
  "cockpitShown",
  "cockpitHidden",
  "recentsPickerShown",
  "recentsPickerHidden",
  "liveSessionChanged",
  "taskOpened",
  "selectionCleared",
  "sidebarViewChanged",
  "filesSubtabChanged",
  "cockpitRailPanelSet",
  "appSettingsOpened",
  "appSettingsClosed",
  "epicSelected",
  "taskBrowsed",
  "kanbanDetailOpened",
  "kanbanDetailClosed",
  "sidebarHiddenSet",
  "tabOpened",
  "logPreviewOpened",
  "gitDiffTabOpened",
  "tabMarkdownModeChanged",
  "globalMarkdownModeChanged",
  "gitRepositoryRevealed",
  "gitRepositoryRevealDismissed",
  "fileBrowserRevealRequested",
  "fileBrowserDirectoryRevealed",
  "workspaceBrowserRevealed",
  "cockpitAiToolInspected",
  "cockpitAiMessageInspected",
  "cockpitAiSelectionChanged",
  "cockpitAiActivityCategoryEnabledSet",
  "cockpitAiToolGroupEnabledSet",
  "smokeScreenshotSelected",
  "openFile",
  "openBuiltInAsset",
  "openTaskArtifactForTask",
  "openTaskByPath",
  "revealDirectoryInFileBrowser",
  "revealFileInProjectBrowser",
  "chooseSmokeScreenshot",
  "inspectCockpitAiTool",
];

describe("A12 frontend test enforcement", () => {
  const testFile = "src/__tests__/nested/probe.test.tsx";
  const bundleTest = "src/__tests__/bundledPiToolPromptWording.repo.test.ts";
  const rule = "no-restricted-syntax";
  const error = expect.objectContaining({
    severity: 2,
    message: "A12: Repair the test, or delete it and record why in the task trace.",
  });

  it.each(["skip", "skipIf", "runIf", "todo", "only", "fails"])(
    "rejects %s on tests, suites, and option objects",
    async (mode) => {
      const args = "('probe', () => {})";
      const condition = mode.endsWith("If") ? "(true)" : "";
      const members = `import { it, describe } from 'vitest';
        it.${mode}${condition}${args};
        describe['${mode}']${condition}${args};`;
      const options = `import { test, suite } from 'vitest';
        test('probe', { ${mode}: true }, () => {});
        suite('probe', { '${mode}': true }, () => {});`;
      expect(await findings(members, testFile, rule)).toEqual([error, error]);
      expect(await findings(options, testFile, rule)).toEqual([error, error]);
      expect(await findings(members, bundleTest, rule)).toEqual(
        mode === "skipIf" ? [] : [error, error],
      );
      expect(await findings(options, bundleTest, rule)).toEqual([error, error]);
    },
  );

  it("rejects chained and namespace forms even with an inline disable", async () => {
    const code = `/* eslint-disable no-restricted-syntax */
      import * as vitest from 'vitest';
      vitest.test.concurrent.only('probe', () => {});
      vitest.suite.sequential('probe', { ['skip']: true }, () => {});`;
    expect(await findings(code, testFile, rule)).toEqual([error, error]);
  });

  it.each(["@ts-nocheck", "@ts-ignore"])("rejects %s in frontend tests", async (directive) => {
    const code = `// ${directive}\nimport 'vitest';`;
    const [result] = await findings(code, testFile, "@typescript-eslint/ban-ts-comment");
    expect(result).toMatchObject({ severity: 2, message: expect.stringContaining(directive) });
  });

  it("allows an ordinary typed test with unrelated skip data", async () => {
    const code = `import { it, expect } from 'vitest';
      it('keeps test data', { timeout: 100 }, () => {
        const fixture = { skip: true };
        expect(fixture.skip).toBe(true);
      });`;
    const [result] = await eslint.lintText(code, { filePath: testFile });
    expect(result.messages).toEqual([]);
  });

  it("lists only the exact bundled Pi test as a skipIf exception", async () => {
    const { default: config } = await import(
      new URL("../../eslint.config.mjs", import.meta.url).href
    );
    expect(
      config
        .filter((entry: { name?: string }) => entry.name === "frontend-tests/a12-skip-if-exception")
        .map((entry: { files?: string[] }) => entry.files),
    ).toEqual([[bundleTest]]);
  });
});

describe("frontend architecture flat config", () => {
  it("makes effect-state updates errors while retaining reasoned local exceptions", async () => {
    const rule = "react-hooks/set-state-in-effect";
    const prelude = "import { useEffect, useState } from 'react';";
    const forbidden = `${prelude}
      function Probe({ value }) {
        const [state, setState] = useState('');
        useEffect(() => {
          setState(value);
        }, [value]);
        return state;
      }`;
    const result = await findings(forbidden, "src/hooks/useProbe.ts", rule);
    expect(result).toHaveLength(1);
    expect(result[0].severity).toBe(2);
    expect(
      await findings(
        forbidden.replace(
          "setState(value);",
          "// eslint-disable-next-line react-hooks/set-state-in-effect -- Synchronize this request lifetime before its async completion.\n          setState(value);",
        ),
        "src/hooks/useProbe.ts",
        rule,
      ),
    ).toEqual([]);
    expect(
      await findings(
        `${prelude}
      function Probe() {
        const [state, setState] = useState('');
        return <button onClick={() => setState('clicked')}>{state}</button>;
      }`,
        "src/components/Probe.tsx",
        rule,
      ),
    ).toEqual([]);
    const rules = (await eslint.calculateConfigForFile("src/hooks/useProbe.ts"))?.rules;
    assert.isDefined(rules, "Expected ESLint rules for src/hooks/useProbe.ts");
    expect(rules["react-hooks/exhaustive-deps"][0]).toBe(1);
  });

  it("directs component helpers to responsibility-appropriate feature layers", async () => {
    const [result] = await findings(
      "export function helper() {}",
      "src/components/Probe.tsx",
      exportRule,
    );
    for (const destination of ["domain/", "application/", "model/", "shared contracts"])
      expect(result.message).toContain(destination);
    expect(result.message).not.toMatch(/lib\/|parsers\/|utils\.ts/);
  });

  it("keeps only live store view-library handle restrictions", async () => {
    const rules = (await eslint.calculateConfigForFile("src/store/probe.ts"))?.rules;
    assert.isDefined(rules, "Expected ESLint rules for src/store/probe.ts");
    const restriction = rules["no-restricted-imports"][1];
    expect(JSON.stringify(restriction)).not.toContain("xterm");
    for (const live of [
      "react-arborist",
      "monaco-editor",
      "RefObject",
      "MutableRefObject",
      "useRef",
    ])
      expect(JSON.stringify(restriction)).toContain(live);
  });

  it.each(intentNames)(
    "reserves intent spelling %s at both boundaries, not gestures",
    async (name) => {
      const prelude = `import { useEffect } from 'react'; import { ${name} as intent } from './actions';`;
      for (const dispatch of [
        `dispatch(${name}());`,
        "dispatch(intent());",
        `store.dispatch(slice.actions.${name}());`,
        `store['dispatch'](slice.actions['${name}']());`,
      ]) {
        expect(
          await findings(
            `${prelude} useEffect(() => { ${dispatch} }, []);`,
            "src/hooks/useProbe.ts",
            effectRule,
          ),
        ).toHaveLength(1);
        expect(
          await findings(
            `${prelude} const notification = () => { ${dispatch} };`,
            "src/store/thunks/harnessThunks.ts",
            harnessRule,
          ),
        ).toHaveLength(1);
        expect(
          await findings(
            `${prelude} const onClick = () => { ${dispatch} };`,
            "src/hooks/useProbe.ts",
            effectRule,
          ),
        ).toHaveLength(0);
        expect(
          await findings(
            `${prelude} const onClick = () => { ${dispatch} };`,
            "src/store/thunks/userThunks.ts",
            harnessRule,
          ),
        ).toHaveLength(0);
      }
    },
  );

  it("preserves nested sidebar keyboard and recents gestures registered in an effect", async () => {
    const code = `${imports}
useEffect(() => {
  const handleKeyDown = (event: KeyboardEvent) => {
    if (event.metaKey) { dispatch(sidebarViewChanged('tasks')); dispatch(sidebarHiddenSet(false)); }
    else { dispatch(sidebarHiddenSet(true)); dispatch(userRecentsPickerShown()); }
  };
  window.addEventListener('keydown', handleKeyDown, { capture: true });
  return () => window.removeEventListener('keydown', handleKeyDown, { capture: true });
}, []);`;
    expect(await findings(code, "src/hooks/useAppLifecycle.ts", effectRule)).toHaveLength(0);
  });

  it.each([
    "sessionUpdated",
    "sessionConnecting",
    "sessionConnected",
    "sessionPathUpdated",
    "piRpcSessionRegistered",
    "taskRemembered",
    "tabContentLoaded",
    "tabsRefreshedFromDisk",
    "refreshOpenCleanTabsFromDisk",
    "refreshWorkspaceSummary",
    "ensureDirectoryLoaded",
  ])("permits fact/load %s at both boundaries", async (name) => {
    expect(
      await findings(
        `${imports} useEffect(() => dispatch(${name}()), []);`,
        "src/hooks/useProbe.ts",
        effectRule,
      ),
    ).toHaveLength(0);
  });
  it.each([
    ["sonarjs/no-inverted-boolean-check", "const result = !(left === right);", 1],
    ["sonarjs/no-inverted-boolean-check", "const result = left !== right;", 0],
    ["sonarjs/no-element-overwrite", "const a = []; a[0] = 1; a[0] = 2;", 1],
    ["sonarjs/no-element-overwrite", "const a = []; a[0] = 1; a[1] = 2;", 0],
  ])("incremental check %s: %s", async (rule, code, count) => {
    expect(await findings(code, "src/lib/probe.ts", rule)).toHaveLength(count);
    expect(await findings(code, "src/__tests__/probe.test.ts", rule)).toHaveLength(0);
  });
  it("rejects direct user intent inside an effect with realistic bindings", async () => {
    const code = `${imports}
function useProbe() {
  const dispatch = useAppDispatch();
  useEffect(() => { dispatch(userCockpitShown()); }, [dispatch]);
}`;
    expect(await findings(code, "src/hooks/useProbe.ts", effectRule)).toHaveLength(1);
  });

  it.each([
    ["expression body", "useEffect(() => dispatch(userCockpitShown()), []);", 1],
    [
      "asserted expression callback",
      "useEffect((() => dispatch(userCockpitShown())) as () => void, []);",
      1,
    ],
    [
      "nested assertions and block callback",
      "useEffect(((() => { dispatch(userCockpitShown()); }) as () => void) as () => void, []);",
      1,
    ],
    [
      "asserted callback with React import alias",
      "effect((() => dispatch(userCockpitShown())) as () => void, []);",
      1,
    ],
    [
      "asserted referenced const",
      "const sync = () => dispatch(userCockpitShown()); useEffect(sync as () => void, []);",
      1,
    ],
    [
      "asserted referenced declaration",
      "useEffect(sync as () => void, []); function sync() { dispatch(userCockpitShown()); }",
      1,
    ],
    ["asserted domain fact", "useEffect((() => dispatch(sessionUpdated())) as () => void, []);", 0],
    [
      "asserted deferred gesture",
      "useEffect((() => { const click = () => dispatch(userCockpitShown()); target.addEventListener('click', click); }) as () => void, []);",
      0,
    ],
    [
      "asserted shadowed hook",
      "function nested(useEffect) { useEffect((() => dispatch(userCockpitShown())) as () => void, []); }",
      0,
    ],
    [
      "asserted shadowed alias",
      "function nested(effect) { effect((() => dispatch(userCockpitShown())) as () => void, []); }",
      0,
    ],
    [
      "asserted unrelated hook",
      "other.useEffect((() => dispatch(userCockpitShown())) as () => void, []);",
      0,
    ],
    [
      "asserted mutable callback limitation",
      "let sync = () => dispatch(userCockpitShown()); useEffect(sync as () => void, []);",
      0,
    ],
    [
      "asserted callback alias limitation",
      "const sync = () => dispatch(userCockpitShown()); const alias = sync; useEffect(alias as () => void, []);",
      0,
    ],
    [
      "nested control flow",
      "useEffect(() => { if (ready) dispatch(userCockpitShown()); }, []);",
      1,
    ],
    ["namespace", "React.useEffect(() => { dispatch(userCockpitShown()); }, []);", 1],
    ["computed namespace", "React['useEffect'](() => dispatch(userCockpitShown()), []);", 1],
    ["import alias", "effect(() => dispatch(userCockpitShown()), []);", 1],
    ["namespace import alias", "R.useEffect(() => dispatch(userCockpitShown()), []);", 1],
    ["action alias", "useEffect(() => dispatch(show()), []);", 1],
    [
      "member dispatch/action",
      "useEffect(() => store.dispatch(actions.userCockpitShown()), []);",
      1,
    ],
    ["IIFE", "useEffect(() => { (() => dispatch(userCockpitShown()))(); }, []);", 1],
    [
      "function IIFE",
      "useEffect(() => { (function () { dispatch(userCockpitShown()); })(); }, []);",
      1,
    ],
    ["cleanup", "useEffect(() => { return () => dispatch(userCockpitShown()); }, []);", 1],
    ["expression cleanup", "useEffect(() => () => dispatch(userCockpitShown()), []);", 1],
    [
      "referenced const",
      "const sync = () => dispatch(userCockpitShown()); useEffect(sync, []);",
      1,
    ],
    [
      "referenced declaration",
      "useEffect(sync, []); function sync() { dispatch(userCockpitShown()); }",
      1,
    ],
    ["domain fact", "useEffect(() => dispatch(sessionUpdated()), []);", 0],
    ["gesture", "const onClick = () => dispatch(userCockpitShown());", 0],
    [
      "deferred gesture",
      "useEffect(() => { const click = () => dispatch(userCockpitShown()); target.addEventListener('click', click); }, []);",
      0,
    ],
    [
      "nested declaration",
      "useEffect(() => { function click() { dispatch(userCockpitShown()); } }, []);",
      0,
    ],
    [
      "shadowed hook",
      "function nested(useEffect) { useEffect(() => dispatch(userCockpitShown()), []); }",
      0,
    ],
    [
      "shadowed namespace",
      "function nested(React) { React.useEffect(() => dispatch(userCockpitShown()), []); }",
      0,
    ],
    [
      "shadowed alias",
      "function nested(effect) { effect(() => dispatch(userCockpitShown()), []); }",
      0,
    ],
    ["non-hook member", "other.useEffect(() => dispatch(userCockpitShown()), []);", 0],
    [
      "mutable callback limitation",
      "let sync = () => dispatch(userCockpitShown()); useEffect(sync, []);",
      0,
    ],
    [
      "indirect call limitation",
      "const sync = () => dispatch(userCockpitShown()); useEffect(() => sync(), []);",
      0,
    ],
    [
      "dispatch alias limitation",
      "const send = dispatch; useEffect(() => send(userCockpitShown()), []);",
      0,
    ],
    [
      "deferred factory result",
      "useEffect(() => { const handler = (() => () => dispatch(userCockpitShown()))(); }, []);",
      0,
    ],
  ])("effect: %s", async (_label, body, count) => {
    const code = `${imports}
import { useEffect as effect } from 'react';
import * as R from 'react';
import { userCockpitShown as show } from '../store/actions';
function useProbe() { const dispatch = useAppDispatch(); ${body} }`;
    expect(await findings(code, "src/hooks/useProbe.ts", effectRule)).toHaveLength(count);
  });

  it.each([
    "() => dispatch(userCockpitShown())",
    "(() => dispatch(userCockpitShown())) as () => void",
  ])("does not recognize an unrelated imported hook name: %s", async (callback) => {
    expect(
      await findings(
        `import { useEffect } from 'other'; useEffect(${callback}, []);`,
        "src/hooks/probe.ts",
        effectRule,
      ),
    ).toHaveLength(0);
  });

  it.each([
    ["dispatch(userCockpitShown());", 1],
    ["api.dispatch(actions.userToggleCockpit());", 1],
    ["api['dispatch'](actions['userCockpitShown']());", 1],
    ["import { userCockpitShown as show } from './actions'; dispatch(show());", 1],
    ["dispatch(sessionUpdated());", 0],
    ["dispatch(userland());", 0],
    ["other(userCockpitShown());", 0],
    ["dispatch();", 0],
    ["dispatch(userCockpitShown);", 0],
  ])("harness dispatch: %s", async (code, count) => {
    expect(await findings(code, "src/store/thunks/harnessThunks.ts", harnessRule)).toHaveLength(
      count,
    );
  });

  it.each([
    ["import { useEffect } from 'react'; useEffect(() => {}, []);", 1],
    ["import { useEffect as effect } from 'react'; effect(() => {}, []);", 1],
    ["import * as R from 'react'; R.useEffect(() => {}, []);", 1],
    ["import React from 'react'; React['useEffect'](() => {}, []);", 1],
    ["import * as React from 'other'; React.useEffect(() => {}, []);", 0],
    ["const view = <Surface handlers={{ onClick }} />;", 0],
    ["const view = <Surface onClick={onClick} />; useAppLifecycle();", 0],
    ["function useEffect() {} useEffect();", 0],
    ["import React from 'react'; function probe(React) { React.useEffect(); }", 0],
  ])("App shell: %s", async (code, count) => {
    expect(await findings(code, "src/App.tsx", appRule)).toHaveLength(count);
  });

  it.each([
    ["export function helper() {}", 1],
    ["export const helper = () => 1;", 1],
    ["const helper = 1; export { helper };", 1],
    ["export { helper } from './logic';", 1],
    ["export function Component() { return <div />; }", 0],
    ["export default function Component() { return <div />; }", 0],
    ["export type helper = string;", 0],
    ["type helper = string; export type { helper };", 0],
    ["type helper = string; export { type helper };", 0],
    ["export type { helper } from './types';", 0],
  ])("component exports: %s", async (code, count) => {
    expect(await findings(code, "src/components/Probe.tsx", exportRule)).toHaveLength(count);
  });

  it.each([
    ["src/App.tsx", effectRule, 1],
    ["src/components/Probe.tsx", effectRule, 1],
    ["src/surfaces/Probe.tsx", effectRule, 1],
    ["src/hooks/useProbe.ts", effectRule, 1],
    ["src/store/probe.ts", effectRule, 0],
    ["src/__tests__/probe.test.ts", effectRule, 0],
    ["src/app/events/fileWatcher.ts", harnessRule, 1],
    ["src/store/thunks/harnessThunks.ts", harnessRule, 1],
    ["src/store/ordinary.ts", harnessRule, 0],
    ["src/hooks/useProbe.ts", harnessRule, 0],
    ["src/components/Probe.tsx", exportRule, 1],
    ["src/surfaces/Probe.tsx", exportRule, 1],
    ["src/lib/probe.ts", exportRule, 0],
    ["src/__tests__/probe.test.tsx", exportRule, 0],
    ["src/App.tsx", appRule, 1],
    ["src/components/Probe.tsx", appRule, 0],
  ])("routes %s / %s", async (file, rule, count) => {
    const probes: Record<string, string> = {
      [effectRule]: `${imports} useEffect(() => dispatch(userCockpitShown()), []);`,
      [harnessRule]: "dispatch(userCockpitShown());",
      [exportRule]: "export function helper() {}",
      [appRule]: "import { useEffect } from 'react'; useEffect(() => {}, []);",
    };
    expect(await findings(probes[rule], file, rule)).toHaveLength(count);
  });

  it.each([
    ["src/store/probe.ts", "import { useRef } from 'react';", "no-restricted-imports", 1],
    [
      "src/store/probe.ts",
      "import type { TreeApi } from 'react-arborist';",
      "no-restricted-imports",
      1,
    ],
    [
      "src/store/probe.ts",
      "import type { editor } from 'monaco-editor';",
      "no-restricted-imports",
      1,
    ],
    ["src/hooks/probe.ts", "import { useRef } from 'react';", "no-restricted-imports", 0],
    ["src/lib/probe.ts", "import React from 'react';", "no-restricted-imports", 1],
    ["src/lib/probe.tsx", "const view = <div />;", "no-restricted-syntax", 1],
    ["src/lib/probe.tsx", "const view = <>text</>;", "no-restricted-syntax", 1],
    ["src/components/Probe.tsx", "invoke('command');", "no-restricted-syntax", 0],
    ["src/services/probe.ts", "invoke('command');", "no-restricted-syntax", 0],
    [
      "src/features/workspace/domain/probe.ts",
      "import React from 'react';",
      "no-restricted-imports",
      1,
    ],
    ["src/parsers/probe.ts", "import React from 'react';", "no-restricted-imports", 1],
    ["src/surfaces/Probe.tsx", "invoke('command');", "no-restricted-syntax", 0],
  ])("existing built-in boundary %s: %s", async (file, code, rule, count) => {
    expect(await findings(code, file, rule)).toHaveLength(count);
  });
});
