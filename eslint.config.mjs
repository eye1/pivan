import js from "@eslint/js";
import tseslint from "typescript-eslint";
import reactHooks from "eslint-plugin-react-hooks";

/**
 * Custom rule: no-harness-ui-dispatch
 *
 * Enforces A14.2 event contract: external event handlers (harness thunks,
 * harness listener, file watcher listener) must never dispatch UI intent
 * actions. UI intent actions follow the naming convention: "user" prefix
 * (e.g. userTabActivated, userCockpitShown, userSelectionCleared).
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
    // Naming convention: UI intent actions are prefixed with "user"
    const UI_INTENT_PATTERN = /^user[A-Z]/;

    return {
      CallExpression(node) {
        // Match dispatch(userXxx(...))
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
            context.report({
              node,
              message: `Harness event handler must not dispatch UI intent action "${firstArg.callee.name}". External events write domain facts only — UI changes must be derived through selectors (A14.2 event contract).`,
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
 *
 * Only active on `src/App.tsx`.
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
      // Ignore _-prefixed unused vars
      "@typescript-eslint/no-unused-vars": [
        "error",
        {
          argsIgnorePattern: "^_",
          varsIgnorePattern: "^_",
          caughtErrorsIgnorePattern: "^_",
        },
      ],
      // Downgrade advisory rules to warnings
      "react-hooks/exhaustive-deps": "warn",
      "react-hooks/set-state-in-effect": "warn",
    },
  },
  // Test files: relax style rules
  {
    files: ["src/__tests__/**/*.ts", "src/__tests__/**/*.tsx"],
    rules: {
      "@typescript-eslint/ban-ts-comment": "off",
      "@typescript-eslint/no-explicit-any": "off",
      "@typescript-eslint/no-unsafe-function-type": "off",
    },
  },
  // Custom rule: no-component-export
  // React components are PascalCase. Any camelCase export from a component
  // or surface file is pure logic that belongs in lib/, parsers/, or utils.ts.
  // Applies to src/components/ and src/surfaces/ — the only dirs where
  // PascalCase normally means "component". No allowlist needed.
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
                // PascalCase (starts uppercase) = component → allowed
                // camelCase (starts lowercase) = utility → flag it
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
  {
    ignores: ["src-tauri/", "dist/", "node_modules/", "coverage/"],
  },
);
