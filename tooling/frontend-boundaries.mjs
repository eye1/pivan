import { readFileSync, readdirSync } from "node:fs";
import { dirname, relative, resolve } from "node:path";
import { fileURLToPath, URL } from "node:url";
import ts from "typescript";

const root = fileURLToPath(new URL("../", import.meta.url));
const inventory = JSON.parse(
  readFileSync(new URL("./frontend-ownership.json", import.meta.url), "utf8"),
);
export const pureSharedFiles = inventory.pureShared;
// Feature declarations own their entire folder, never a second per-file authority.
// App/platform/shared are reserved outer owners, not feature declarations.
export function createOwnerLookup(owners) {
  const explicit = new Map();
  for (const [owner, value] of Object.entries(owners)) {
    for (const file of value.files) {
      if (file.startsWith("src/features/"))
        throw new Error(`feature ownership must be folder-derived: ${file}`);
      if (explicit.has(file)) throw new Error(`duplicate explicit ownership: ${file}`);
      explicit.set(file, owner);
    }
  }
  return (file) => {
    const feature = /^src\/features\/([^/]+)\//.exec(file)?.[1];
    if (feature) {
      return !["app", "platform", "shared"].includes(feature) &&
        Object.prototype.hasOwnProperty.call(owners, feature)
        ? feature
        : undefined;
    }
    return explicit.get(file);
  };
}

// Scan all browser file kinds, not just importable TypeScript modules.
export function productionFiles(directory) {
  return readdirSync(directory, { withFileTypes: true }).flatMap((entry) => {
    if (["__tests__", "piExtensions"].includes(entry.name)) return [];
    const file = `${directory}/${entry.name}`;
    return entry.isDirectory() ? productionFiles(file) : [file];
  });
}

export function createOwnership(owners, files) {
  const lookup = createOwnerLookup(owners);
  const actual = new Set(files);
  for (const value of Object.values(owners)) {
    for (const file of value.files) {
      if (!actual.has(file)) throw new Error(`stale explicit ownership: ${file}`);
    }
  }
  return new Map(
    files.map((file) => {
      const owner = lookup(file);
      if (!owner) throw new Error(`no frontend owner: ${file}`);
      return [file, owner];
    }),
  );
}
const ownerOf = createOwnerLookup(inventory.owners);
const config = ts.readConfigFile(resolve(root, "tsconfig.json"), ts.sys.readFile);
if (config.error) throw new Error(ts.flattenDiagnosticMessageText(config.error.messageText, "\n"));
const options = ts.parseJsonConfigFileContent(config.config, ts.sys, root).options;

function sourcePath(file) {
  return relative(root, file).replaceAll("\\", "/");
}

function layerOf(file) {
  return /^src\/features\/[^/]+\/(domain|application|model|ui|state|hooks|events)\//.exec(
    file,
  )?.[1];
}

function resolveImport(specifier, filename) {
  const clean = specifier.replace(/\?(raw|url)$/, "");
  const resolved = ts.resolveModuleName(clean, filename, options, ts.sys).resolvedModule;
  if (resolved && !resolved.isExternalLibraryImport) return sourcePath(resolved.resolvedFileName);
  if (clean.startsWith(".")) {
    // Assets use exact paths; unknown relative targets fail ownership checks.
    return sourcePath(resolve(dirname(filename), clean));
  }
  return null;
}

function violation(from, to, typeOnly) {
  const owner = ownerOf(from);
  const targetOwner = ownerOf(to);
  const layer = layerOf(from);
  const pure = layer === "domain" || layer === "application" || inventory.pureShared.includes(from);
  if (
    !to.startsWith("src/") ||
    to.startsWith("src/__tests__/") ||
    to.startsWith("src/piExtensions/")
  ) {
    return "production cannot import tests, Node/Pi runtime or tooling";
  }
  if (!targetOwner || !ts.sys.fileExists(resolve(root, to))) return "target has no frontend owner";
  if (pure) {
    if (inventory.pureShared.includes(to)) return null;
    const allowedLayers = layer === "application" ? ["domain", "application"] : ["domain"];
    if (owner === targetOwner && allowedLayers.includes(layerOf(to))) return null;
    return "inward dependency: domain/application may use only own inward layers and approved pure shared contracts";
  }
  // model/ is a pure projection layer: type-only imports fall through to the outer rules.
  if (layer === "model" && !typeOnly) {
    if (inventory.pureShared.includes(to)) return null;
    if (owner === targetOwner && ["domain", "model"].includes(layerOf(to))) return null;
    if (targetOwner === "shared" && /^src\/(lib|parsers)\//.test(to)) return null;
    return "model dependency: runtime imports are limited to own domain/model and shared pure logic";
  }
  // Redux inference is an erased type contract, never permission to import the
  // singleton store into a feature or shared adapter. Inward layers were checked above.
  if (typeOnly && inventory.stateTypeEntrypoints.includes(to)) return null;
  if (owner === targetOwner || targetOwner === "shared" || targetOwner === "platform") return null;
  if (owner === "shared" || owner === "platform")
    return "shared/platform must not depend on feature policy or app composition";
  if (targetOwner === "app") {
    if (inventory.appEntrypoints.includes(to)) return null;
    return "outer adapters must use a named app composition entrypoint";
  }
  const publicTarget = (inventory.publicEntrypoints[targetOwner] ?? []).includes(to);
  if (!publicTarget) return "cross-feature private import: use a named public entrypoint";
  if (owner === "app" || (inventory.publicDependencies[owner] ?? []).includes(targetOwner))
    return null;
  return "undeclared public feature dependency";
}

export const frontendBoundaries = {
  meta: {
    type: "problem",
    docs: { description: "Resolved feature ownership and inward dependencies (T0977)" },
    schema: [],
  },
  create(context) {
    const filename = context.filename;
    const from = sourcePath(filename);
    const layer = layerOf(from);
    const pure =
      layer === "domain" || layer === "application" || inventory.pureShared.includes(from);
    const migrated = Boolean(ownerOf(from)) || from.startsWith("src/features/");
    function check(node, typeOnly = false) {
      if (typeof node?.value !== "string") {
        if (migrated)
          context.report({
            node,
            message: "Computed module loading is forbidden in migrated code.",
          });
        return;
      }
      const to = resolveImport(node.value, filename);
      const problem = to
        ? violation(from, to, typeOnly)
        : pure
          ? "inward dependency: no external packages in pure policy"
          : layer === "model" && !typeOnly
            ? "model dependency: no runtime external packages"
            : null;
      if (problem) context.report({ node, message: `${problem}: ${node.value}` });
    }
    return {
      Program(node) {
        if (!ownerOf(from)) context.report({ node, message: "source has no frontend owner" });
      },
      ImportDeclaration(node) {
        const typeOnly =
          node.importKind === "type" ||
          (node.specifiers.length > 0 &&
            node.specifiers.every((specifier) => specifier.importKind === "type"));
        check(node.source, typeOnly);
      },
      ExportNamedDeclaration(node) {
        const typeOnly =
          node.exportKind === "type" ||
          (node.specifiers.length > 0 &&
            node.specifiers.every((specifier) => specifier.exportKind === "type"));
        if (node.source) check(node.source, typeOnly);
      },
      ExportAllDeclaration(node) {
        check(node.source, node.exportKind === "type");
      },
      ImportExpression(node) {
        check(node.source);
      },
      TSImportType(node) {
        check(node.source, true);
      },
      TSImportEqualsDeclaration(node) {
        if (node.moduleReference.type === "TSExternalModuleReference")
          check(node.moduleReference.expression);
      },
      CallExpression(node) {
        if (
          node.callee.type === "Identifier" &&
          node.callee.name === "require" &&
          node.arguments[0]
        )
          check(node.arguments[0]);
      },
    };
  },
};
