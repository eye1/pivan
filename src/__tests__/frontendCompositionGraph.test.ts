import { readFileSync } from "node:fs";
import { createOwnership, productionFiles } from "../../frontend-tooling/frontend-boundaries.mjs";
import { dirname, relative, resolve } from "node:path";
import ts from "typescript";
import { expect, it } from "vitest";

const inventory = JSON.parse(readFileSync("frontend-tooling/frontend-ownership.json", "utf8")) as {
  owners: Record<string, { files: string[] }>;
};
const files = [...createOwnership(inventory.owners, productionFiles("src")).keys()];
const config = ts.readConfigFile("tsconfig.json", ts.sys.readFile);
if (config.error) throw new Error(ts.flattenDiagnosticMessageText(config.error.messageText, "\n"));
const options = ts.parseJsonConfigFileContent(config.config, ts.sys, process.cwd()).options;

function runtimeImports(file: string): string[] {
  const source = ts.createSourceFile(
    file,
    readFileSync(file, "utf8"),
    ts.ScriptTarget.Latest,
    true,
  );
  const targets: string[] = [];
  function visit(node: ts.Node) {
    let specifier: ts.Node | undefined;
    if (ts.isImportDeclaration(node)) {
      const clause = node.importClause;
      const bindings = clause?.namedBindings;
      const typesOnly =
        clause?.isTypeOnly ||
        (bindings &&
          ts.isNamedImports(bindings) &&
          !clause?.name &&
          bindings.elements.length > 0 &&
          bindings.elements.every((entry) => entry.isTypeOnly));
      if (!typesOnly) specifier = node.moduleSpecifier;
    } else if (ts.isExportDeclaration(node) && !node.isTypeOnly) {
      const typesOnly =
        node.exportClause &&
        ts.isNamedExports(node.exportClause) &&
        node.exportClause.elements.length > 0 &&
        node.exportClause.elements.every((entry) => entry.isTypeOnly);
      if (!typesOnly) specifier = node.moduleSpecifier;
    } else if (
      ts.isCallExpression(node) &&
      (node.expression.kind === ts.SyntaxKind.ImportKeyword ||
        (ts.isIdentifier(node.expression) && node.expression.text === "require"))
    ) {
      specifier = node.arguments[0];
      expect(specifier && ts.isStringLiteral(specifier), `${file}: computed module loading`).toBe(
        true,
      );
    }
    if (specifier && ts.isStringLiteral(specifier)) {
      const name = specifier.text.replace(/\?(raw|url)$/, "");
      const target = ts.resolveModuleName(name, resolve(file), options, ts.sys).resolvedModule;
      if (target && !target.isExternalLibraryImport)
        targets.push(relative(process.cwd(), target.resolvedFileName));
      else if (name.startsWith("."))
        targets.push(relative(process.cwd(), resolve(dirname(file), name)));
    }
    ts.forEachChild(node, visit);
  }
  visit(source);
  return targets;
}

it("keeps actual store/provider/shell and all browser runtime imports acyclic and owned", () => {
  const graph = new Map(
    files.filter((file) => /\.tsx?$/.test(file)).map((file) => [file, runtimeImports(file)]),
  );
  const visited = new Set<string>();
  function visit(file: string, ancestors: string[]) {
    expect(files, `Unowned runtime target from ${ancestors[ancestors.length - 1]}`).toContain(file);
    if (ancestors.includes(file))
      throw new Error(`Runtime cycle: ${[...ancestors, file].join(" -> ")}`);
    if (visited.has(file)) return;
    for (const target of graph.get(file) ?? []) visit(target, [...ancestors, file]);
    visited.add(file);
  }
  for (const file of graph.keys()) visit(file, []);
  expect(visited).toContain("src/store/store.ts");
  expect(visited).toContain("src/surfaces/PiSessionPanel.tsx");
});
