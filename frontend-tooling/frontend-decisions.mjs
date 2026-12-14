import { basename } from "node:path";
import ts from "typescript";

const hookName = /^use[A-Z]/;
const workflowImport = /services|store|thunks|state|application|adapters|commands|slice|platform/i;
const workflowCall = /^(dispatch|invoke|listen)$/;
const effectCall = /^dispatch$|\.then$|^invoke|Thunk$|^set[A-Z]/;
const logicalOperators = new Set([
  ts.SyntaxKind.AmpersandAmpersandToken,
  ts.SyntaxKind.BarBarToken,
  ts.SyntaxKind.QuestionQuestionToken,
]);

function moduleRole(file) {
  if (
    file.endsWith(".tsx") &&
    /\/ui\/|^src\/(surfaces|components)\/|^src\/(app\/)?[^/]+\.tsx$/.test(file)
  ) {
    return "ui";
  }
  return file.includes("/hooks/") || hookName.test(basename(file)) ? "hook" : "other";
}

export function parseSource(file, text) {
  const source = ts.createSourceFile(file, text, ts.ScriptTarget.Latest, true);
  if (source.parseDiagnostics.length) {
    throw new Error(
      ts
        .formatDiagnostics(source.parseDiagnostics, {
          getCurrentDirectory: () => "",
          getCanonicalFileName: (name) => name,
          getNewLine: () => "\n",
        })
        .trim(),
    );
  }
  return source;
}

export function relativeValueImports(source) {
  const imports = [];
  for (const statement of source.statements) {
    if (!ts.isImportDeclaration(statement) || !ts.isStringLiteral(statement.moduleSpecifier)) {
      continue;
    }
    const specifier = statement.moduleSpecifier.text;
    const clause = statement.importClause;
    if (!/^\.\.?\//.test(specifier) || clause?.isTypeOnly) continue;
    const names = clause?.name ? [clause.name.text] : [];
    const bindings = clause?.namedBindings;
    if (bindings) {
      if (ts.isNamespaceImport(bindings)) names.push(bindings.name.text);
      else
        names.push(
          ...bindings.elements.filter((entry) => !entry.isTypeOnly).map((entry) => entry.name.text),
        );
    }
    if (!clause || names.length > 0) imports.push({ specifier, names });
  }
  return imports;
}

function isFunction(node) {
  return (
    ts.isFunctionDeclaration(node) ||
    ts.isArrowFunction(node) ||
    ts.isFunctionExpression(node) ||
    ts.isMethodDeclaration(node)
  );
}

function functionIsHook(node, source) {
  const variable = ts.isVariableDeclaration(node.parent) ? node.parent.name : undefined;
  return [node.name, variable].some((name) => name && hookName.test(name.getText(source)));
}

function isModuleHelper(node) {
  if (ts.isFunctionDeclaration(node)) return ts.isSourceFile(node.parent);
  return (
    ts.isVariableDeclaration(node.parent) &&
    ts.isVariableStatement(node.parent.parent.parent) &&
    ts.isSourceFile(node.parent.parent.parent.parent)
  );
}

function callRoot(expression) {
  while (ts.isPropertyAccessExpression(expression) || ts.isElementAccessExpression(expression)) {
    expression = expression.expression;
  }
  return ts.isIdentifier(expression) ? expression.text : undefined;
}

function functionSignals(node, source, workflowImports) {
  const async = node.modifiers?.some(({ kind }) => kind === ts.SyntaxKind.AsyncKeyword);
  let decision = Boolean(async);
  let workflow = decision;
  let effects = 0;
  const containsJsx = (child) => {
    if (ts.isJsxElement(child) || ts.isJsxSelfClosingElement(child) || ts.isJsxFragment(child)) {
      return true;
    }
    if (ts.isAwaitExpression(child)) {
      decision = workflow = true;
    }
    if (
      ts.isIfStatement(child) ||
      ts.isSwitchStatement(child) ||
      ts.isConditionalExpression(child) ||
      (ts.isBinaryExpression(child) && logicalOperators.has(child.operatorToken.kind))
    ) {
      decision = true;
    }
    if (ts.isCallExpression(child)) {
      const callee = child.expression.getText(source);
      if (effectCall.test(callee)) effects++;
      if (workflowCall.test(callee) || workflowImports.has(callRoot(child.expression))) {
        workflow = true;
      }
    }
    return ts.forEachChild(child, containsJsx);
  };
  return { jsx: Boolean(containsJsx(node)), decision: decision || effects > 1, workflow };
}

export function analyzeModule(file, text, thresholds) {
  const source = parseSource(file, text);
  const imports = relativeValueImports(source);
  const workflowImports = new Set(
    imports.filter(({ specifier }) => workflowImport.test(specifier)).flatMap(({ names }) => names),
  );
  let decisionBytes = 0;
  let pureRuleBytes = 0;
  let workflowBytes = 0;
  function visit(node) {
    if (isFunction(node) && !functionIsHook(node, source)) {
      const { jsx, decision, workflow } = functionSignals(node, source, workflowImports);
      if (!jsx) {
        const bytes = node.getEnd() - node.getStart(source);
        if (decision && bytes >= thresholds.minDecisionUnitBytes) {
          decisionBytes += bytes;
          if (workflow) workflowBytes += bytes;
          else if (isModuleHelper(node)) pureRuleBytes += bytes;
        }
        return;
      }
    }
    ts.forEachChild(node, visit);
  }
  visit(source);
  const role = moduleRole(file);
  return {
    file,
    role,
    imports,
    fileBytes: Buffer.byteLength(text),
    decisionBytes,
    pureRuleBytes,
    workflowBytes,
    rulesInside: role !== "other" && pureRuleBytes >= thresholds.rulesInsideBytes,
    workflowInside:
      (role === "ui" && workflowBytes >= thresholds.uiWorkflowBytes) ||
      (role === "hook" && workflowBytes >= thresholds.hookWorkflowBytes),
  };
}
