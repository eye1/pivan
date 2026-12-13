import { nonRenderingTypes, testRoot, testType } from "../frontend-test-types.mjs";

const renderCalls = new Set(["render", "renderHook"]);
const renderImport =
  /^(?:@testing-library\/|react-dom(?:\/|$)|\.\.?\/(?:[^/]+\/)*test-utils(?:\.[cm]?[jt]sx?)?$)/;

const noRendering = {
  meta: { type: "problem", schema: [] },
  create(context) {
    const typed = testType(context.filename);
    if (!typed) return {};
    function report(node) {
      context.report({
        node,
        message: `${typed.type} tests must not render. Use a journey or UI test, or move the decision inward.`,
      });
    }
    function checkImport(source) {
      if (typeof source?.value === "string" && renderImport.test(source.value)) report(source);
    }
    return {
      ImportDeclaration: (node) => checkImport(node.source),
      ExportNamedDeclaration: (node) => checkImport(node.source),
      ExportAllDeclaration: (node) => checkImport(node.source),
      ImportExpression: (node) => checkImport(node.source),
      TSExternalModuleReference: (node) => checkImport(node.expression),
      CallExpression({ callee, arguments: args }) {
        if (callee.type === "Identifier") {
          if (callee.name === "require") checkImport(args[0]);
          if (renderCalls.has(callee.name)) report(callee);
        } else if (callee.type === "MemberExpression") {
          const name = callee.computed ? callee.property.value : callee.property.name;
          if (renderCalls.has(name)) report(callee);
        }
      },
    };
  },
};

export const frontendTestTypeLint = {
  name: "frontend-tests/types",
  files: nonRenderingTypes.map((type) => `${testRoot}**/*.${type}.test.{ts,tsx}`),
  plugins: { "frontend-test-types": { rules: { "no-rendering": noRendering } } },
  rules: { "frontend-test-types/no-rendering": "error" },
};
