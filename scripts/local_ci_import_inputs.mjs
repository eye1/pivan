// Bound source-discovered frontend inputs; unsupported graphs execute fresh.
// This is a read-only eligibility probe, never a substitute for tsc/lint/build.
import fs from "node:fs";
import path from "node:path";
import { isBuiltin } from "node:module";
import ts from "typescript";

const root = fs.realpathSync(path.resolve(process.argv[2] ?? process.cwd()));
process.chdir(root);
const inside = (file) => {
  const relative = path.relative(root, path.resolve(file));
  if (relative === ".." || relative.startsWith(`..${path.sep}`) || path.isAbsolute(relative))
    return false;
  const name = relative.split(path.sep).join("/");
  const excluded = [
    ".git",
    "dist",
    "src-tauri/target",
    "src-tauri/gen/schemas",
    "src-tauri/bundled-pi-cli/node_modules",
    "node_modules/.vite",
    "node_modules/.vite-temp",
  ];
  return (
    !relative.split(path.sep).includes(".pytest_cache") &&
    !excluded.some((prefix) => name === prefix || name.startsWith(prefix + "/"))
  );
};
const unsupported = () => {
  throw new Error("unbounded frontend import/config input");
};
const pending = new Set();
const inspected = new Set();

function reference(text, owner, asset = false) {
  if (asset && (text.startsWith("data:") || text.startsWith("#"))) return;
  if (text.includes("\\") || text.includes("&")) unsupported();
  text = decodeURIComponent(text).split(/[?#]/)[0];
  if (isBuiltin(text)) return;
  if (text.startsWith("/") || text.includes(":")) unsupported();
  if (asset || text.startsWith(".")) {
    const resolved = path.resolve(path.dirname(owner), text);
    if (!inside(resolved)) unsupported();
    if (!asset) {
      for (const base of [resolved, resolved.replace(/\.[cm]?jsx?$/, "")]) {
        for (const suffix of [
          "",
          ".ts",
          ".tsx",
          ".js",
          ".jsx",
          ".mjs",
          ".cjs",
          ".d.ts",
          "/index.ts",
          "/index.js",
        ]) {
          const file = base + suffix;
          if (/\.[cm]?[jt]sx?$/.test(file) && fs.existsSync(file) && fs.statSync(file).isFile())
            pending.add(file);
        }
      }
      if (pending.size > 10000) unsupported();
    }
  } else {
    if (text.split("/").includes("..")) unsupported();
    const name = text.startsWith("@") ? text.split("/").slice(0, 2).join("/") : text.split("/")[0];
    if (!fs.existsSync(path.join(root, "node_modules", name, "package.json"))) unsupported();
  }
}

function inspect(source) {
  if (source.parseDiagnostics.length) unsupported();
  if (inspected.has(source.fileName)) return;
  inspected.add(source.fileName);
  for (const item of source.referencedFiles ?? []) reference(item.fileName, source.fileName, true);
  for (const item of source.typeReferenceDirectives ?? [])
    reference(item.fileName, source.fileName);
  const literal = (node) => {
    if (!node || !ts.isStringLiteralLike(node)) unsupported();
    reference(node.text, source.fileName);
  };
  function visit(node) {
    if (ts.isImportDeclaration(node) || ts.isExportDeclaration(node)) {
      if (node.moduleSpecifier) literal(node.moduleSpecifier);
    } else if (ts.isImportTypeNode(node) && ts.isLiteralTypeNode(node.argument)) {
      literal(node.argument.literal);
    } else if (ts.isCallExpression(node) && node.expression.kind === ts.SyntaxKind.ImportKeyword) {
      literal(node.arguments[0]);
    } else if (
      ts.isCallExpression(node) &&
      ts.isIdentifier(node.expression) &&
      node.expression.text === "require"
    ) {
      literal(node.arguments[0]);
    } else if (
      ts.isNewExpression(node) &&
      ts.isIdentifier(node.expression) &&
      node.expression.text === "URL" &&
      node.arguments?.[1] &&
      ts.isPropertyAccessExpression(node.arguments[1]) &&
      ts.isMetaProperty(node.arguments[1].expression) &&
      node.arguments[1].name.text === "url"
    ) {
      const target = node.arguments[0];
      if (!ts.isStringLiteralLike(target)) unsupported();
      reference(target.text, source.fileName, true);
    } else if (
      ts.isPropertyAccessExpression(node) &&
      ts.isMetaProperty(node.expression) &&
      node.name.text.startsWith("glob")
    ) {
      unsupported();
    }
    ts.forEachChild(node, visit);
  }
  visit(source);
}

function assets(text, owner) {
  for (const match of text.matchAll(/(?:url\s*\(\s*|@import\s+)(['"]?)([^'"\s)]+)\1/gi)) {
    reference(match[2], owner, true);
  }
}

try {
  const config = ts.readConfigFile(path.join(root, "tsconfig.json"), ts.sys.readFile);
  if (config.error) unsupported();
  const parsed = ts.parseJsonConfigFileContent(config.config, ts.sys, root);
  if (parsed.errors.length) unsupported();
  const program = ts.createProgram({
    rootNames: parsed.fileNames,
    options: parsed.options,
    projectReferences: parsed.projectReferences,
  });
  for (const source of program.getSourceFiles()) {
    // Bind implicitly discovered ambient types too, not just explicit imports.
    if (!inside(source.fileName) || source.fileName.endsWith(".rs")) unsupported();
    if (!source.fileName.includes(`${path.sep}node_modules${path.sep}`)) inspect(source);
  }
  // The other knip native entry is pinned separately: its one computed import
  // is a runtime-only CLI path which knip cannot resolve or execute.
  const fixture = path.join(root, "src-tauri/test-fixtures/auth-model-runtime.js");
  if (fs.existsSync(fixture)) pending.add(fixture);
  for (const file of pending) {
    inspect(ts.createSourceFile(file, fs.readFileSync(file, "utf8"), ts.ScriptTarget.Latest, true));
  }
  function walk(directory) {
    for (const item of fs.readdirSync(directory, { withFileTypes: true })) {
      const file = path.join(directory, item.name);
      if (item.isSymbolicLink()) unsupported();
      if (item.isDirectory()) walk(file);
      else if (file.endsWith(".css")) assets(fs.readFileSync(file, "utf8"), file);
    }
  }
  walk(path.join(root, "src"));
  const index = path.join(root, "index.html");
  if (fs.existsSync(index)) {
    const html = fs.readFileSync(index, "utf8");
    assets(html, index);
    for (const match of html.matchAll(
      /\b(?:src|href|srcset|imagesrcset|poster|data)\s*=\s*(?:"([^"]*)"|'([^']*)'|([^\s"'>]+))/gi,
    )) {
      const text = match[1] ?? match[2] ?? match[3];
      if (!text.startsWith("data:") && /[\s,]/.test(text)) unsupported();
      // Vite HTML root-relative resources stay inside the project/public tree.
      reference(text.startsWith("/") && !text.startsWith("//") ? `.${text}` : text, index, true);
    }
    for (const match of html.matchAll(/<script\b[^>]*>([\s\S]*?)<\/script>/gi)) {
      inspect(ts.createSourceFile(index, match[1], ts.ScriptTarget.Latest, true, ts.ScriptKind.JS));
    }
  }
  console.log(JSON.stringify({ supported: true }));
} catch {
  console.log(
    JSON.stringify({ supported: false, reason: "unbounded frontend import/config input" }),
  );
}
