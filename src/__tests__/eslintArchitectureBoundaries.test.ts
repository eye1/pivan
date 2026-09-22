import { ESLint } from "eslint";
import { describe, expect, it } from "vitest";

const eslint = new ESLint();
const transportRule = "no-raw-tauri-invoke/no-raw-tauri-invoke";
const eventRule = "no-harness-ui-dispatch/no-harness-ui-dispatch";

async function count(code: string, filePath: string, ruleId: string) {
  const [result] = await eslint.lintText(code, { filePath });
  expect(result.messages.filter((message) => message.fatal)).toEqual([]);
  return result.messages.filter((message) => message.ruleId === ruleId).length;
}

for (const root of ["lib", "harness", "parsers"]) {
  describe(`pure logic: ${root}`, () => {
    for (const extension of ["ts", "tsx"]) {
      it.each(["react", "react/jsx-runtime", "react/jsx-dev-runtime"])(
        `rejects %s imports in ${extension}`,
        async (source) => {
          expect(
            await count(
              `import * as React from '${source}';`,
              `src/${root}/probe.${extension}`,
              "no-restricted-imports",
            ),
          ).toBe(1);
        },
      );
      it(`retains type-only restriction and valid pure logic in ${extension}`, async () => {
        const file = `src/${root}/probe.${extension}`;
        expect(
          await count("import type { ReactNode } from 'react';", file, "no-restricted-imports"),
        ).toBe(1);
        expect(
          await count(
            "import { parse } from './parse'; export const result = parse('text');",
            file,
            "no-restricted-imports",
          ),
        ).toBe(0);
      });
    }
    it.each(["<div />", "<>text</>"])("rejects %s without imports", async (jsx) => {
      expect(
        await count(`const view = ${jsx};`, `src/${root}/probe.tsx`, "no-restricted-syntax"),
      ).toBe(1);
    });
  });
}

for (const root of ["components", "surfaces", "hooks"]) {
  for (const extension of ["ts", "tsx"]) {
    describe(`transport: ${root}/${extension}`, () => {
      it.each([
        ["import { invoke } from '@tauri-apps/api/core'; invoke('cmd');", 1],
        [
          "import { invoke as call } from '@tauri-apps/api/core'; async function run() { await call<string>('cmd'); }",
          1,
        ],
        ["import * as core from '@tauri-apps/api/core'; void core.invoke('cmd');", 1],
        ["import * as core from '@tauri-apps/api/core'; core['invoke']('cmd');", 1],
        [
          "import { invoke } from '@tauri-apps/api/core'; function run(invoke) { invoke('cmd'); } invoke('cmd');",
          1,
        ],
        [
          "import { invoke as call } from '@tauri-apps/api/core'; function run(call) { call('cmd'); }",
          0,
        ],
        [
          "import * as core from '@tauri-apps/api/core'; function run(core) { core.invoke('cmd'); }",
          0,
        ],
        [
          "import * as core from '@tauri-apps/api/core'; { const core = client; core['invoke']('cmd'); }",
          0,
        ],
        ["function invoke() {} invoke('cmd'); client.invoke('cmd');", 0],
        ["import { invoke } from './service'; invoke('cmd');", 0],
        ["import * as core from './service'; core.invoke('cmd');", 0],
        // Deliberate limits: local alias/dataflow and dynamic members are not analyzed.
        ["import { invoke } from '@tauri-apps/api/core'; const call = invoke; call('cmd');", 0],
        [
          "import * as core from '@tauri-apps/api/core'; const key = 'invoke'; core[key]('cmd');",
          0,
        ],
        [
          "import * as core from '@tauri-apps/api/core'; const { invoke } = core; invoke('cmd');",
          0,
        ],
      ])("recognizes lexical provenance: %s", async (code, expected) => {
        expect(await count(code, `src/${root}/probe.${extension}`, transportRule)).toBe(expected);
      });
      it("permits React and typed services", async () => {
        const file = `src/${root}/probe.${extension}`;
        expect(await count("import React from 'react';", file, "no-restricted-imports")).toBe(0);
        expect(
          await count(
            "import { writeSelfScreenshot } from '../services/screenshots'; writeSelfScreenshot('path', 'png');",
            file,
            transportRule,
          ),
        ).toBe(0);
      });
    });
  }
  it(`permits JSX in ${root}`, async () => {
    expect(
      await count("const view = <><div /></>;", `src/${root}/probe.tsx`, "no-restricted-syntax"),
    ).toBe(0);
  });
}

it.each(["src/services/probe.ts", "src/store/thunks/probe.ts", "src/__tests__/probe.test.ts"])(
  "preserves transport routing outside UI owners: %s",
  async (file) => {
    expect(
      await count(
        "import { invoke } from '@tauri-apps/api/core'; invoke('cmd');",
        file,
        transportRule,
      ),
    ).toBe(0);
  },
);

for (const file of [
  "src/store/thunks/harnessThunks.ts",
  "src/store/harnessListener.ts",
  "src/store/fileWatcherListener.ts",
  "src/hooks/usePiRpcEvents.ts",
  "src/features/session-events/application/router.ts",
  "src/features/session-events/application/response.ts",
  "src/features/session-events/application/workflow.ts",
  "src/features/session-events/events/factsAdapter.ts",
  "src/features/session-events/events/effectsAdapter.ts",
  "src/features/session-events/events/presentationAdapter.ts",
  "src/features/session-events/events/subscriptions.ts",
  "src/features/session-events/events/contextAdapter.ts",
]) {
  it(`enforces external events including deferred callbacks: ${file}`, async () => {
    expect(await count("dispatch(userCockpitShown());", file, eventRule)).toBe(1);
    expect(
      await count(
        "import { userCockpitShown as show } from './actions'; const callback = () => dispatch(show());",
        file,
        eventRule,
      ),
    ).toBe(1);
    expect(await count("store.dispatch(actions.userCockpitShown());", file, eventRule)).toBe(1);
    expect(
      await count(
        "dispatch(sessionUpdated()); store.dispatch(actions.sessionUpdated());",
        file,
        eventRule,
      ),
    ).toBe(0);
  });
}

it.each([
  "src/hooks/useDevBridge.ts",
  "src/hooks/useProbe.ts",
  "src/store/thunks/userThunks.ts",
  "src/components/Probe.tsx",
])("preserves ordinary user handlers: %s", async (file) => {
  expect(
    await count(
      "const onClick = async () => { await save(); dispatch(userCockpitShown()); };",
      file,
      eventRule,
    ),
  ).toBe(0);
});

it("preserves overlapping effect, transport and store import restrictions", async () => {
  const file = "src/hooks/usePiRpcEvents.ts";
  const code =
    "import { useEffect } from 'react'; import { invoke } from '@tauri-apps/api/core'; useEffect(() => { invoke('cmd'); dispatch(userCockpitShown()); }, []);";
  expect(await count(code, file, transportRule)).toBe(1);
  expect(await count(code, file, eventRule)).toBe(1);
  expect(await count(code, file, "no-user-action-in-effect/no-user-dispatch-in-effect")).toBe(1);
  expect(
    await count(
      "import { useRef } from 'react'; dispatch(userCockpitShown());",
      "src/store/harnessListener.ts",
      "no-restricted-imports",
    ),
  ).toBe(1);
});
