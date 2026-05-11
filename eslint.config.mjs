import js from "@eslint/js";
import tseslint from "typescript-eslint";
import reactHooks from "eslint-plugin-react-hooks";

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
  {
    ignores: ["src-tauri/", "dist/", "node_modules/", "coverage/"],
  },
);
