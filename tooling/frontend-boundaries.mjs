import { readFileSync } from "node:fs";
import { dirname, relative, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import ts from "typescript";

const root = fileURLToPath(new URL("../", import.meta.url));
const inventory = JSON.parse(
  readFileSync(new URL("./frontend-ownership.json", import.meta.url), "utf8"),
);
export const pureSharedFiles = inventory.pureShared;
const ownership = new Map(
  Object.entries(inventory.owners).flatMap(([owner, value]) =>
    value.files.map((file) => [file, owner]),
  ),
);
const config = ts.readConfigFile(resolve(root, "tsconfig.app.json"), ts.sys.readFile);
const options = ts.parseJsonConfigFileContent(config.config, ts.sys, root).options;

function sourcePath(file) {
  return relative(root, file).replaceAll("\\", "/");
}

function ownerOf(file) {
  // Synthetic/new feature paths still get layer checks; the inventory test requires
  // every real file to be registered explicitly (no catch-all production ownership).
  return ownership.get(file) ?? /^src\/features\/([^/]+)\//.exec(file)?.[1];
}

function layerOf(file) {
  return /^src\/features\/[^/]+\/(domain|application|ui|state|hooks|events)\//.exec(file)?.[1];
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

function violation(from, to) {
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
  if (!ownership.has(to)) return "target has no frontend owner";
  if (pure) {
    if (inventory.pureShared.includes(to)) return null;
    const allowedLayers = layer === "application" ? ["domain", "application"] : ["domain"];
    if (owner === targetOwner && allowedLayers.includes(layerOf(to))) return null;
    return "inward dependency: domain/application may use only own inward layers and approved pure shared contracts";
  }
  const featureTarget = to.startsWith("src/features/");
  const featureSource = from.startsWith("src/features/");
  const publicTarget = (inventory.publicEntrypoints[targetOwner] ?? []).includes(to);
  if (featureTarget && owner !== targetOwner) {
    if (!publicTarget) return "cross-feature private import: use a named public entrypoint";
    if (owner === "app" || (inventory.publicDependencies[owner] ?? []).includes(targetOwner))
      return null;
    return "undeclared public feature dependency";
  }
  if (featureSource && !featureTarget) {
    if (inventory.pureShared.includes(to) || inventory.legacyEdges[from]?.targets.includes(to))
      return null;
    return "migrated feature cannot acquire unapproved legacy dependencies";
  }
  if (owner === targetOwner || targetOwner === "shared" || owner === "app") return null;
  if (inventory.legacyEdges[from]?.targets.includes(to)) return null;
  return "new cross-owner legacy edge needs an exact removal owner";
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
    const migrated = from.startsWith("src/features/") || inventory.pureShared.includes(from);
    function check(node) {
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
        ? violation(from, to)
        : pure
          ? "inward dependency: no external packages in pure policy"
          : null;
      if (problem) context.report({ node, message: `${problem}: ${node.value}` });
    }
    return {
      ImportDeclaration(node) {
        check(node.source);
      },
      ExportNamedDeclaration(node) {
        if (node.source) check(node.source);
      },
      ExportAllDeclaration(node) {
        check(node.source);
      },
      ImportExpression(node) {
        check(node.source);
      },
      TSImportType(node) {
        check(node.source);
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
