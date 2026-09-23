import js from "@eslint/js";
import { frontendBoundaries, pureSharedFiles } from "./tooling/frontend-boundaries.mjs";
import tseslint from "typescript-eslint";
import reactHooks from "eslint-plugin-react-hooks";
import sonarjs from "eslint-plugin-sonarjs";
import {
  dispatchedUserAction,
  isReactUseEffect,
  noUserDispatchInEffect,
  noRawTauriInvoke,
} from "./tooling/eslint/architecture.mjs";

/**
 * Custom rule: no-harness-ui-dispatch
 *
 * Enforces A14.2 event contract: external event handlers (harness thunks,
 * harness listener, file watcher listener) must never dispatch UI intent
 * actions or user-gesture thunks. UI intent actions follow the naming
 * convention: "user" prefix (e.g. userTabActivated, userCockpitShown,
 * userSelectionCleared). Known user-gesture thunks such as userToggleCockpit are
 * equally forbidden in external-event paths.
 *
 * UI changes must be derived through selectors (A13). Only user gestures may
 * dispatch UI intent actions (A14).
 */
const noHarnessUiDispatch = {
  meta: {
    type: "problem",
    docs: {
      description:
        "Forbid UI intent action dispatches in harness event handlers (A14.2 event contract)",
    },
    schema: [],
  },
  create(context) {
    return {
      CallExpression(node) {
        const dispatchedName = dispatchedUserAction(context, node);
        if (dispatchedName) {
          context.report({
            node,
            message: `Harness event handler must not dispatch UI intent action/thunk "${dispatchedName}". External events write domain facts only — UI changes must be derived through selectors (A14.2 event contract).`,
          });
        }
      },
    };
  },
};

/**
 * Custom rule: no-app-tsx-prop-relay
 *
 * Enforces the App.tsx shell-composition architecture:
 * - Forbids `useEffect(` calls (must use `useAppLifecycle`)
 * - Forbids `handlers={{...}}` prop patterns (surfaces dispatch to Redux directly)
 */
const noAppTsxPropRelay = {
  meta: {
    type: "problem",
    docs: {
      description: "Forbid useEffect and handler-prop glue in App.tsx to enforce shell composition",
    },
    schema: [],
  },
  create(context) {
    return {
      CallExpression(node) {
        if (isReactUseEffect(context, node)) {
          context.report({
            node,
            message:
              "App.tsx must not call useEffect. Move lifecycle effects to useAppLifecycle() instead.",
          });
        }
      },
      JSXAttribute(node) {
        if (
          node.name.type === "JSXIdentifier" &&
          node.name.name === "handlers" &&
          node.value?.type === "JSXExpressionContainer" &&
          node.value.expression.type === "ObjectExpression"
        ) {
          context.report({
            node,
            message:
              "App.tsx must not pass handler objects as props. Surfaces must dispatch to Redux directly.",
          });
        }
      },
    };
  },
};

export default tseslint.config(
  js.configs.recommended,
  ...tseslint.configs.recommended,
  {
    plugins: {
      "react-hooks": reactHooks,
    },
    rules: {
      ...reactHooks.configs.recommended.rules,
      "@typescript-eslint/no-unused-vars": [
        "error",
        {
          argsIgnorePattern: "^_",
          varsIgnorePattern: "^_",
          caughtErrorsIgnorePattern: "^_",
        },
      ],
      "react-hooks/exhaustive-deps": "warn",
      "react-hooks/set-state-in-effect": "warn",
    },
  },
  // Test files: relax style rules while still bounding file growth.
  {
    files: ["src/__tests__/**/*.ts", "src/__tests__/**/*.tsx"],
    rules: {
      "@typescript-eslint/ban-ts-comment": "off",
      "@typescript-eslint/no-explicit-any": "off",
      "@typescript-eslint/no-unsafe-function-type": "off",
      "max-lines": ["error", { max: 3000, skipBlankLines: true, skipComments: true }],
    },
  },
  // Baseline maintainability and security guardrails for production frontend code.
  // The limits are intentionally evidence-based: current broad frontend complexity
  // thresholds at 20/35 are noisy, while max 55 catches new hotspots and the five
  // existing large hotspots are documented below instead of folded into unrelated
  // refactors.
  {
    files: ["src/**/*.ts", "src/**/*.tsx"],
    ignores: ["src/__tests__/**"],
    plugins: {
      sonarjs,
    },
    rules: {
      complexity: ["error", { max: 55 }],
      "max-lines": ["error", { max: 900, skipBlankLines: true, skipComments: true }],
      "no-new-func": "error",
      "no-script-url": "error",
      "sonarjs/cognitive-complexity": ["error", 80],
      "sonarjs/no-duplicated-branches": "error",
      "sonarjs/no-empty-collection": "error",
      "sonarjs/no-hardcoded-passwords": "error",
      "sonarjs/no-identical-expressions": "error",
      "sonarjs/no-inverted-boolean-check": "error",
      "sonarjs/no-element-overwrite": "error",
      "sonarjs/no-redundant-assignments": "error",
      "sonarjs/no-useless-catch": "error",
      "no-restricted-properties": [
        "error",
        {
          property: "innerHTML",
          message:
            "Avoid raw innerHTML in production frontend code. Use React rendering or a reviewed sanitizer boundary instead.",
        },
        {
          property: "outerHTML",
          message:
            "Avoid raw outerHTML in production frontend code. Use React rendering or a reviewed sanitizer boundary instead.",
        },
      ],
    },
  },
  // Documented complexity baseline for known pre-existing hotspots. New files and
  // most existing production code are capped at 55 cyclomatic / 80 cognitive;
  // these modules may not grow beyond the measured current hotspot band without
  // a focused refactor task.
  {
    files: [
      "src/features/session-interaction/ui/ActivityFeed.tsx",
      "src/features/session-interaction/ui/PiActivityEntry.tsx",
      "src/features/kanban/ui/KanbanTaskDetailContent.tsx",
      "src/hooks/useDevBridge.ts",
    ],
    rules: {
      complexity: ["error", { max: 110 }],
    },
  },
  {
    files: [
      "src/features/session-interaction/ui/ActivityFeed.tsx",
      "src/features/session-interaction/ui/PiActivityEntry.tsx",
    ],
    rules: {
      "sonarjs/cognitive-complexity": ["error", 220],
    },
  },
  // Custom rule: no-component-export
  {
    files: [
      "src/components/**/*.tsx",
      "src/surfaces/**/*.tsx",
      "src/features/*/ui/**/*.tsx",
      "src/shared/ui/**/*.tsx",
    ],
    plugins: {
      "no-component-export": {
        rules: {
          "no-component-export": {
            meta: {
              type: "problem",
              docs: {
                description:
                  "Forbid camelCase exports from component files (logic-dumping prevention)",
              },
              schema: [],
            },
            create(context) {
              const filename = context.filename ?? context.getFilename?.();
              const base =
                filename
                  ?.split("/")
                  .pop()
                  ?.replace(/\.tsx$/, "") ?? "";

              function reportCamelCaseExport(node, name) {
                if (name && name[0] === name[0].toLowerCase()) {
                  context.report({
                    node,
                    message: `Component file "${base}.tsx" exports "${name}" — move pure logic to lib/, parsers/, or utils.ts.`,
                  });
                }
              }

              return {
                ExportNamedDeclaration(node) {
                  if (node.declaration?.type === "FunctionDeclaration" && node.declaration.id) {
                    reportCamelCaseExport(node, node.declaration.id.name);
                  }
                  if (node.declaration?.type === "VariableDeclaration") {
                    for (const decl of node.declaration.declarations) {
                      if (decl.id.type === "Identifier") {
                        reportCamelCaseExport(node, decl.id.name);
                      }
                    }
                  }
                },
                ExportSpecifier(node) {
                  if (node.exportKind === "type" || node.parent.exportKind === "type") return;
                  if (node.exported.type === "Identifier") {
                    reportCamelCaseExport(node, node.exported.name);
                  }
                },
              };
            },
          },
        },
      },
    },
    rules: {
      "no-component-export/no-component-export": "error",
    },
  },
  // A15: no dispatch(userXxx) inside useEffect — user actions only from user gestures
  {
    files: ["src/**/*.tsx", "src/**/*.ts"],
    ignores: [
      "src/__tests__/**",
      "src/store/**/*.ts",
      "src/features/*/state/**/*.ts",
      "src/app/commands/fileEntryThunks.ts",
    ],
    plugins: {
      "no-user-action-in-effect": {
        rules: {
          "no-user-dispatch-in-effect": noUserDispatchInEffect,
        },
      },
    },
    rules: {
      "no-user-action-in-effect/no-user-dispatch-in-effect": "error",
    },
  },
  // A15: forbid view-library imperative handles (refs) in store/ files.
  // Thunks and slices must not hold refs to DOM, react-arborist, Monaco,
  // xterm, or any other imperative API. All imperative interaction flows
  // through the controlled-view useEffect in the component, never from
  // store code. This structurally enforces the A15 one-way gate.
  {
    files: [
      "src/store/**/*.ts",
      "src/features/*/state/**/*.ts",
      "src/app/commands/fileEntryThunks.ts",
      "src/features/session-launch/adapters/sessionNaming.ts",
    ],
    rules: {
      "no-restricted-imports": [
        "error",
        {
          patterns: [
            {
              group: ["react-arborist"],
              message:
                "react-arborist types (TreeApi, NodeApi) are view-library handles. " +
                "They must never appear in store/ code. Update Redux state instead; " +
                "the controlled-view useEffect in the component will sync to the tree (A15).",
            },
            {
              group: ["monaco-editor", "@monaco-editor/*"],
              message:
                "Monaco editor types are view-library handles. They must never appear " +
                "in store/ code. Editor state goes through Redux tabs/content actions (A15).",
            },
            {
              group: ["@xterm/xterm"],
              message:
                "xterm types are view-library handles. They must never appear in store/ code. " +
                "Terminal state goes through Redux harness/sessions actions (A15).",
            },
          ],
          paths: [
            {
              name: "react",
              importNames: ["RefObject", "MutableRefObject", "useRef"],
              message:
                "React refs are imperative handles and must never appear in store/ code. " +
                "Use Redux state for cross-boundary communication; keep refs inside components (A15).",
            },
          ],
        },
      ],
    },
  },
  // Custom rule: App.tsx shell composition enforcement
  {
    files: ["src/App.tsx"],
    plugins: {
      "no-app-tsx-prop-relay": {
        rules: { "no-app-tsx-prop-relay": noAppTsxPropRelay },
      },
    },
    rules: {
      "no-app-tsx-prop-relay/no-app-tsx-prop-relay": "error",
    },
  },
  // Custom rule: A14.2 event contract — no UI dispatch in harness event handlers
  {
    files: [
      "src/store/thunks/harnessThunks.ts",
      "src/store/harnessListener.ts",
      "src/app/events/fileWatcher.ts",
      "src/hooks/usePiRpcEvents.ts",
      "src/features/session-events/application/**/*.ts",
      "src/features/*/events/**/*.{ts,tsx}",
    ],
    plugins: {
      "no-harness-ui-dispatch": {
        rules: { "no-harness-ui-dispatch": noHarnessUiDispatch },
      },
    },
    rules: {
      "no-harness-ui-dispatch/no-harness-ui-dispatch": "error",
    },
  },
  // A16: pure-logic roots must not contain React or JSX
  // Blocks both explicit React imports AND JSX syntax (which works without
  // import React in React 19 via the automatic JSX transform).
  {
    files: [
      "src/{lib,harness,parsers}/**/*.{ts,tsx}",
      "src/features/*/{domain,application}/**/*.{ts,tsx}",
      "src/features/session-launch/adapters/default{Model,Thinking}.ts",
      "src/features/session-interaction/adapters/piImageAttachments.ts",
      "src/features/kanban/model/**/*.{ts,tsx}",
      "src/features/cockpit/model/**/*.{ts,tsx}",
      "src/features/workspace/model/**/*.{ts,tsx}",
      "src/features/git/nativeSync.ts",
      "src/shared/rendering/**/*.{ts,tsx}",
      ...pureSharedFiles,
    ],
    rules: {
      "no-restricted-imports": [
        "error",
        {
          patterns: [
            {
              group: ["react", "react/*"],
              message:
                "lib/, harness/ and parsers/ are pure logic — no React imports allowed. " +
                "Move React-dependent code to components/ or hooks/.",
            },
          ],
        },
      ],
      "no-restricted-syntax": [
        "error",
        {
          selector: "JSXElement",
          message:
            "lib/, harness/ and parsers/ are pure logic — no JSX allowed. " +
            "Move components to components/ or surfaces/.",
        },
        {
          selector: "JSXFragment",
          message:
            "lib/, harness/ and parsers/ are pure logic — no JSX allowed. " +
            "Move components to components/ or surfaces/.",
        },
      ],
    },
  },
  // A17: UI/lifecycle owners use typed services, not raw Tauri transport.
  {
    files: [
      "src/{components,surfaces,hooks}/**/*.{ts,tsx}",
      "src/features/*/{ui,hooks,events}/**/*.{ts,tsx}",
      "src/shared/ui/**/*.{ts,tsx}",
    ],
    plugins: {
      "no-raw-tauri-invoke": {
        rules: { "no-raw-tauri-invoke": noRawTauriInvoke },
      },
    },
    rules: {
      "no-raw-tauri-invoke/no-raw-tauri-invoke": "error",
    },
  },
  {
    files: ["src/**/*.ts", "src/**/*.tsx"],
    ignores: ["src/__tests__/**", "src/piExtensions/**"],
    plugins: { "frontend-boundaries": { rules: { imports: frontendBoundaries } } },
    rules: { "frontend-boundaries/imports": "error" },
  },
  {
    files: ["src/features/*/{domain,application}/**/*.{ts,tsx}", ...pureSharedFiles],
    rules: {
      "no-restricted-globals": [
        "error",
        "window",
        "document",
        "localStorage",
        "sessionStorage",
        "navigator",
        "fetch",
        "setTimeout",
        "setInterval",
        "requestAnimationFrame",
        "globalThis",
        "process",
        "Date",
      ],
    },
  },
  {
    ignores: ["src-tauri/", "dist/", "node_modules/", "coverage/"],
  },
);
