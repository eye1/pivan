import js from "@eslint/js";
import globals from "globals";
import { frontendBoundaries, pureSharedFiles } from "./frontend-tooling/frontend-boundaries.mjs";
import tseslint from "typescript-eslint";
import reactHooks from "eslint-plugin-react-hooks";
import sonarjs from "eslint-plugin-sonarjs";
import {
  dispatchedUserAction,
  isReactUseEffect,
  noUserDispatchInEffect,
  noRawTauriInvoke,
  nativeTransportOnlyThroughSeam,
} from "./frontend-tooling/eslint/architecture.mjs";
import { frontendTestTypeLint } from "./frontend-tooling/eslint/frontend-test-types.mjs";
import { inlineDirectives } from "./frontend-tooling/eslint/disable-reason.mjs";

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

const noAppTsxPropRelay = {
  meta: {
    type: "problem",
    docs: {
      description: "Forbid React useEffect in App.tsx to enforce shell composition",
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
    };
  },
};

const testApiNames = "^(it|test|describe|suite)$";
const restrictedTestModes = "^(skip|skipIf|runIf|todo|only|fails)$";
const a12Message = "A12: Repair the test, or delete it and record why in the task trace.";

function staticName(field, names) {
  return `:matches([computed=false][${field}.name=/${names}/], [${field}.value=/${names}/])`;
}

const testApi = `:matches(Identifier[name=/${testApiNames}/], MemberExpression${staticName("property", testApiNames)})`;
const chainedTestApi = `MemberExpression${staticName("property", "^(concurrent|sequential|shuffle)$")}:has(> ${testApi}.object)`;
const testOrSuite = `:matches(${testApi}, ${chainedTestApi})`;

function restrictedTestMember(names) {
  return {
    selector: `MemberExpression${staticName("property", names)}:has(> ${testOrSuite}.object)`,
    message: a12Message,
  };
}

const monacoDynamicImportRestriction = {
  selector: "ImportExpression[source.value=/^(?:@monaco-editor\\/react|monaco-editor)(?:\\/|$)/]",
  message:
    "Import Monaco at runtime only through src/features/editor/ui/monacoEditorRuntime.ts to prevent the loader from falling back to the CDN.",
};

const a12Restrictions = [
  restrictedTestMember("^(skip|runIf|todo|only|fails)$"),
  {
    selector: `CallExpression:has(> ${testOrSuite}.callee) > ObjectExpression > Property${staticName("key", restrictedTestModes)}`,
    message: a12Message,
  },
];

const repositoryScripts = "scripts/**/*.mjs";

export default tseslint.config(
  js.configs.recommended,
  {
    name: "repository-scripts",
    files: [repositoryScripts],
    languageOptions: { globals: globals.nodeBuiltin },
    linterOptions: { reportUnusedDisableDirectives: "error" },
  },
  {
    ignores: [repositoryScripts],
    extends: tseslint.configs.recommended,
    linterOptions: { reportUnusedDisableDirectives: "error" },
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
      "react-hooks/set-state-in-effect": "error",
    },
  },
  {
    name: "frontend-tests/a12",
    files: ["src/__tests__/**/*.{ts,tsx,js,mjs,cjs}"],
    linterOptions: { noInlineConfig: true },
    rules: {
      "no-restricted-syntax": [
        "error",
        monacoDynamicImportRestriction,
        ...a12Restrictions,
        restrictedTestMember("^skipIf$"),
      ],
    },
  },
  frontendTestTypeLint,
  {
    files: ["src/**/*.{ts,tsx,js,mjs,cjs}"],
    ignores: ["src/__tests__/**"],
    plugins: { "inline-directives": inlineDirectives },
    processor: "inline-directives/retain-reason-errors",
    rules: { "inline-directives/require-disable-reason": "error" },
  },
  {
    name: "frontend-production/typed",
    files: ["src/**/*.{ts,tsx}"],
    ignores: ["src/__tests__/**"],
    languageOptions: {
      parserOptions: { projectService: true, tsconfigRootDir: import.meta.dirname },
    },
    rules: {
      "@typescript-eslint/no-floating-promises": "error",
      "@typescript-eslint/no-misused-promises": "error",
      "@typescript-eslint/switch-exhaustiveness-check": [
        "error",
        { considerDefaultExhaustiveForUnions: true },
      ],
    },
  },
  {
    name: "frontend-tests/a12-skip-if-exception",
    files: ["src/__tests__/bundledPiToolPromptWording.repo.test.ts"],
    rules: {
      "no-restricted-syntax": ["error", monacoDynamicImportRestriction, ...a12Restrictions],
    },
  },
  {
    files: ["src/__tests__/**/*.ts", "src/__tests__/**/*.tsx"],
    rules: {
      "@typescript-eslint/no-explicit-any": "off",
      "@typescript-eslint/no-unsafe-function-type": "off",
      "max-lines": ["error", { max: 3000, skipBlankLines: true, skipComments: true }],
    },
  },
  {
    files: ["src/**/*.ts", "src/**/*.tsx"],
    ignores: ["src/__tests__/**"],
    plugins: {
      sonarjs,
    },
    rules: {
      complexity: ["error", { max: 55 }],
      "no-new-func": "error",
      "no-script-url": "error",
      "sonarjs/cognitive-complexity": ["error", 60],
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
                    message: `Component file "${base}.tsx" exports "${name}" — move feature logic to domain/, application/, or model/ according to responsibility, or to genuinely shared contracts.`,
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
  {
    files: ["src/**/*.{ts,tsx,js,mjs,cjs}"],
    ignores: ["src/__tests__/**", "src/features/editor/ui/monacoEditorRuntime.ts"],
    rules: {
      "no-restricted-syntax": ["error", monacoDynamicImportRestriction],
    },
  },
  {
    files: ["src/**/*.{ts,tsx,js,mjs,cjs}"],
    ignores: ["src/features/editor/ui/monacoEditorRuntime.ts"],
    rules: {
      "@typescript-eslint/no-restricted-imports": [
        "error",
        {
          patterns: [
            {
              group: [
                "@monaco-editor/react",
                "@monaco-editor/react/*",
                "monaco-editor",
                "monaco-editor/*",
              ],
              allowTypeImports: true,
              message:
                "Import Monaco at runtime only through src/features/editor/ui/monacoEditorRuntime.ts to prevent the loader from falling back to the CDN.",
            },
          ],
        },
      ],
    },
  },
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
  {
    files: [
      "src/store/thunks/harnessThunks.ts",
      "src/app/events/**/*.{ts,tsx}",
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
  {
    files: [
      "src/{lib,parsers}/**/*.{ts,tsx}",
      "src/features/*/{domain,application}/**/*.{ts,tsx}",
      "src/features/session-launch/adapters/default{Model,Thinking}.ts",
      "src/features/*/model/**/*.{ts,tsx}",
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
                "Routed pure-logic roots and feature layers must not import React. " +
                "Move React-dependent code to components/ or hooks/.",
            },
          ],
        },
      ],
      "no-restricted-syntax": [
        "error",
        monacoDynamicImportRestriction,
        {
          selector: "JSXElement",
          message:
            "Routed pure-logic roots and feature layers must not contain JSX. " +
            "Move components to components/ or surfaces/.",
        },
        {
          selector: "JSXFragment",
          message:
            "Routed pure-logic roots and feature layers must not contain JSX. " +
            "Move components to components/ or surfaces/.",
        },
      ],
    },
  },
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
    plugins: {
      "native-transport": { rules: { "only-through-seam": nativeTransportOnlyThroughSeam } },
    },
    rules: { "native-transport/only-through-seam": "error" },
  },
  {
    files: ["src/**/*.ts", "src/**/*.tsx"],
    ignores: ["src/__tests__/**", "src/piExtensions/**"],
    plugins: { "frontend-boundaries": { rules: { imports: frontendBoundaries } } },
    rules: { "frontend-boundaries/imports": "error" },
  },
  {
    files: ["src/piExtensions/**/*.{ts,tsx,js,mjs,cjs}"],
    rules: {
      "no-restricted-imports": [
        "error",
        {
          patterns: [
            {
              group: ["**/__tests__", "**/__tests__/**"],
              message:
                "Pi extensions must not import frontend tests. Move shared code out of __tests__.",
            },
          ],
        },
      ],
    },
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
    files: ["src/features/*/model/**/*.{ts,tsx}"],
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
      ],
    },
  },
  {
    ignores: ["src-tauri/", "dist/", "node_modules/", "coverage/"],
  },
);
