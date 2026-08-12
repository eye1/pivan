import js from "@eslint/js";
import tseslint from "typescript-eslint";
import reactHooks from "eslint-plugin-react-hooks";
import sonarjs from "eslint-plugin-sonarjs";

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
    const UI_INTENT_PATTERN = /^user[A-Z]/;
    const UI_INTENT_THUNKS = new Set(["userToggleCockpit"]);

    function getDispatchedCallName(node) {
      if (node.type !== "CallExpression") return null;
      if (node.callee.type === "Identifier") return node.callee.name;
      return null;
    }

    function isForbiddenDispatchName(name) {
      return UI_INTENT_PATTERN.test(name) || UI_INTENT_THUNKS.has(name);
    }

    return {
      CallExpression(node) {
        if (
          node.callee.type === "Identifier" &&
          node.callee.name === "dispatch" &&
          node.arguments.length > 0
        ) {
          const firstArg = node.arguments[0];
          const dispatchedName = getDispatchedCallName(firstArg);
          if (dispatchedName && isForbiddenDispatchName(dispatchedName)) {
            context.report({
              node,
              message: `Harness event handler must not dispatch UI intent action/thunk "${dispatchedName}". External events write domain facts only — UI changes must be derived through selectors (A14.2 event contract).`,
            });
          }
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
      description:
        "Forbid useEffect and handler-prop glue in App.tsx to enforce shell composition",
    },
    schema: [],
  },
  create(context) {
    return {
      CallExpression(node) {
        if (
          node.callee.type === "Identifier" &&
          node.callee.name === "useEffect"
        ) {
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
      "max-lines": [
        "error",
        { max: 3000, skipBlankLines: true, skipComments: true },
      ],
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
      "max-lines": [
        "error",
        { max: 900, skipBlankLines: true, skipComments: true },
      ],
      "no-new-func": "error",
      "no-script-url": "error",
      "sonarjs/cognitive-complexity": ["error", 80],
      "sonarjs/no-duplicated-branches": "error",
      "sonarjs/no-empty-collection": "error",
      "sonarjs/no-hardcoded-passwords": "error",
      "sonarjs/no-identical-expressions": "error",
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
      "src/components/ActivityFeed.tsx",
      "src/components/PiActivityEntry.tsx",
      "src/components/kanban/KanbanTaskDetailContent.tsx",
      "src/hooks/piRpcResponseHandlers.ts",
      "src/hooks/useDevBridge.ts",
    ],
    rules: {
      complexity: ["error", { max: 110 }],
    },
  },
  {
    files: [
      "src/components/ActivityFeed.tsx",
      "src/components/PiActivityEntry.tsx",
    ],
    rules: {
      "sonarjs/cognitive-complexity": ["error", 220],
    },
  },
  // Custom rule: no-component-export
  {
    files: ["src/components/**/*.tsx", "src/surfaces/**/*.tsx"],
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
              const base = filename?.split("/").pop()?.replace(/\.tsx$/, "") ?? "";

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
    ],
    plugins: {
      "no-user-action-in-effect": {
        rules: {
          "no-user-dispatch-in-effect": {
            meta: {
              type: "problem",
              docs: {
                description:
                  "Forbid dispatch(userXxx) inside useEffect — user actions only from user gestures (A14, A15)",
              },
              schema: [],
            },
            create(context) {
              const UI_INTENT_PATTERN = /^user[A-Z]/;

              function isInsideUseEffect(node) {
                let current = node.parent;
                while (current) {
                  if (
                    current.type === "CallExpression" &&
                    current.callee.type === "Identifier" &&
                    current.callee.name === "useEffect"
                  ) {
                    return true;
                  }
                  if (
                    current.type === "FunctionDeclaration" ||
                    current.type === "FunctionExpression" ||
                    current.type === "ArrowFunctionExpression"
                  ) {
                    if (current !== node.parent?.parent) return false;
                  }
                  current = current.parent;
                }
                return false;
              }

              return {
                CallExpression(node) {
                  if (
                    node.callee.type === "Identifier" &&
                    node.callee.name === "dispatch" &&
                    node.arguments.length > 0
                  ) {
                    const firstArg = node.arguments[0];
                    if (
                      firstArg.type === "CallExpression" &&
                      firstArg.callee.type === "Identifier" &&
                      UI_INTENT_PATTERN.test(firstArg.callee.name)
                    ) {
                      if (isInsideUseEffect(node)) {
                        context.report({
                          node,
                          message:
                            "Must not dispatch user-action " + firstArg.callee.name +
                            " inside useEffect. user* actions are UI intent and must only " +
                            "come from direct user gesture handlers (onClick, onKeyDown) " +
                            "or user-gesture thunks (A14, A15).",
                        });
                      }
                    }
                  }
                },
              };
            },
          },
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
    files: ["src/store/**/*.ts"],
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
      "src/store/fileWatcherListener.ts",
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
  // A16: lib/ must not contain React or JSX (pure logic only)
  // Blocks both explicit React imports AND JSX syntax (which works without
  // import React in React 19 via the automatic JSX transform).
  {
    files: ["src/lib/**/*.ts", "src/lib/**/*.tsx"],
    rules: {
      "no-restricted-imports": [
        "error",
        {
          paths: [
            {
              name: "react",
              message:
                "lib/ is for pure logic — no React imports allowed. " +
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
            "lib/ is for pure logic — no JSX allowed. " +
            "Move components to components/ or surfaces/.",
        },
        {
          selector: "JSXFragment",
          message:
            "lib/ is for pure logic — no JSX allowed. " +
            "Move components to components/ or surfaces/.",
        },
      ],
    },
  },
  // A17: components/ must not call invoke() directly (use services/)
  {
    files: ["src/components/**/*.ts", "src/components/**/*.tsx"],
    rules: {
      "no-restricted-syntax": [
        "error",
        {
          selector: "CallExpression[callee.name='invoke']",
          message:
            "Use services/ for Tauri invoke() calls, not raw in components. " +
            "Import from src/services/ instead.",
        },
      ],
    },
  },
  {
    ignores: ["src-tauri/", "dist/", "node_modules/", "coverage/"],
  },
);
