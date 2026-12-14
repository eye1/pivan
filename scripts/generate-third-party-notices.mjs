import { execFileSync } from "node:child_process";
import { existsSync, readFileSync, readdirSync, renameSync, writeFileSync } from "node:fs";
import { basename, dirname, join, relative } from "node:path";
import { fileURLToPath } from "node:url";

const root = fileURLToPath(new URL("../", import.meta.url));
const native = join(root, "src-tauri");
const pi = join(native, "bundled-pi-cli");
const nodeRuntime = join(native, "bundled-node");
const output = join(native, "redistribution", "THIRD-PARTY-NOTICES.txt");
const fallback = (name) => join(root, "scripts", "upstream-license-texts", `${name}.txt`);
const json = (file) => JSON.parse(readFileSync(file, "utf8"));
const text = (file) => {
  const value = readFileSync(file, "utf8").trim();
  if (!value) throw new Error(`Empty notice text: ${file}`);
  return value;
};

function noticeFiles(directory) {
  return readdirSync(directory, { withFileTypes: true })
    .filter(
      (entry) =>
        entry.isFile() &&
        /^(?:licen[cs]es?|copying|copyright|(?:third[-_ ]?party[-_ ]?)?notices?)(?:[-_. ].*|$)/i.test(
          entry.name,
        ),
    )
    .map(({ name }) => join(directory, name))
    .sort();
}

const npmFallbacks = new Map([
  ["react-arborist@3.5.0", [fallback("react-arborist")]],
  ["standardwebhooks@1.1.1", [fallback("standardwebhooks")]],
  ["@aws-sdk/credential-provider-http@3.972.82", [join(pi, "node_modules/@aws-sdk/core/LICENSE")]],
  ["@aws-sdk/credential-provider-login@3.972.87", [join(pi, "node_modules/@aws-sdk/core/LICENSE")]],
  ["@aws-sdk/nested-clients@3.997.54", [join(pi, "node_modules/@aws-sdk/core/LICENSE")]],
  ["proxy-agent-negotiate@1.1.0", [fallback("MIT")]],
  ...[
    "pi-agent-core",
    "pi-ai",
    "pi-codemode",
    "pi-coding-agent",
    "pi-mcp",
    "pi-schema",
    "pi-telemetry",
    "pi-tui",
  ].map((name) => [`@earendil-works/${name}@1.10.0`, [fallback("earendil-pi")]]),
]);

function npmNotices(directory, metadata) {
  const files = noticeFiles(directory);
  if (files.length) return files.map((file) => [basename(file), text(file)]);
  const id = `${metadata.name}@${metadata.version}`;
  if (id === "data-uri-to-buffer@4.0.1") {
    const license = text(join(directory, "README.md")).match(/\(The MIT License\)[\s\S]+$/)?.[0];
    if (!license?.includes("Copyright (c) 2014 Nathan Rajlich"))
      throw new Error(`Missing README licence for ${id}`);
    return [["README.md (licence section)", license]];
  }
  return (npmFallbacks.get(id) ?? []).map((file) => [basename(file), text(file)]);
}

function installedPiPackages(directory = join(pi, "node_modules")) {
  if (!existsSync(directory)) return [];
  return readdirSync(directory, { withFileTypes: true }).flatMap((entry) => {
    const path = join(directory, entry.name);
    if (entry.name.startsWith(".")) return [];
    if (!entry.isDirectory())
      throw new Error(`Unexpected entry in bundled Pi dependencies: ${path}`);
    if (entry.name.startsWith("@")) return installedPiPackages(path);
    return [relative(pi, path), ...installedPiPackages(join(path, "node_modules"))];
  });
}

function npmComponents(directory, bundled) {
  const { packages } = json(join(directory, "package-lock.json"));
  if (bundled) {
    const installed = installedPiPackages();
    if (!installed.length)
      throw new Error("Prepare bundled Pi before generating third-party notices");
    for (const path of installed) {
      if (!packages[path] || packages[path].dev)
        throw new Error(`Unexpected bundled Pi dependency: ${path}`);
    }
  }
  return Object.entries(packages).flatMap(([path, row]) => {
    if (!path || row.dev) return [];
    const packageDir = join(directory, path);
    const manifest = join(packageDir, "package.json");
    if (!existsSync(manifest) && row.optional) return [];
    const metadata = json(manifest);
    if (metadata.version !== row.version)
      throw new Error(`Lock drift for ${path}: expected ${row.version}, found ${metadata.version}`);
    const license =
      typeof metadata.license === "string"
        ? metadata.license
        : (metadata.license?.type ?? row.license);
    const author = typeof metadata.author === "string" ? metadata.author : metadata.author?.name;
    return [
      {
        name: metadata.name,
        version: metadata.version,
        license,
        links: [
          row.resolved,
          metadata.name === "elkjs" && `https://github.com/kieler/elkjs/tree/${metadata.version}`,
        ],
        notes: [
          author && `Package author: ${author}`,
          metadata.name === "elkjs" &&
            metadata.version === "0.9.3" &&
            "ELK Java sources for this build: https://github.com/eclipse-elk/elk/tree/v0.9.1 plus https://github.com/eclipse-elk/elk/pull/955 (see https://github.com/kieler/elkjs/releases/tag/0.9.3).",
          metadata.name === "@earendil-works/pi-claude-code" &&
            "Modified by Pivan at bundle preparation time (scripts/patch-bundled-claude-code.mjs).",
        ],
        texts: npmNotices(packageDir, metadata),
      },
    ];
  });
}

function bundledNodeComponent() {
  const stamp = join(nodeRuntime, ".pivan-node-version");
  if (!existsSync(stamp))
    throw new Error("Prepare bundled Node (npm run bundled-node:prepare) before generating notices");
  const [version] = readFileSync(stamp, "utf8").trim().split(" ");
  return {
    name: "Node.js",
    version,
    license: "MIT and bundled third-party component licences",
    links: [
      `https://nodejs.org/dist/v${version}/node-v${version}-darwin-arm64.tar.gz`,
      `https://github.com/nodejs/node/tree/v${version}`,
    ],
    notes: [
      "Shipped unmodified as the single bin/node binary from the official release; the LICENSE below also covers Node's bundled components.",
    ],
    texts: [["LICENSE", text(join(nodeRuntime, "LICENSE"))]],
  };
}

function rustNotices(pkg) {
  const directory = dirname(pkg.manifest_path);
  const files = new Set(noticeFiles(directory));
  if (pkg.license_file) files.add(join(directory, pkg.license_file));
  if (!files.size) {
    if (pkg.repository === "https://github.com/madsmtm/objc2" && /\bMIT\b/.test(pkg.license)) {
      files.add(fallback("objc2"));
      files.add(fallback("MIT"));
    }
    if (pkg.name === "selectors" && pkg.license === "MPL-2.0") files.add(fallback("MPL-2.0"));
    if (pkg.name === "alloc-stdlib" && pkg.version === "0.3.0") files.add(fallback("alloc-stdlib"));
    if (pkg.name === "tiktoken-rs" && pkg.version === "0.7.0") files.add(fallback("tiktoken-rs"));
  }
  return [...files].map((file) => [basename(file), text(file)]);
}

function rustComponents() {
  const target =
    process.env.TAURI_ENV_TARGET_TRIPLE ||
    execFileSync("cargo", ["-vV"], { encoding: "utf8", cwd: native }).match(/^host: (\S+)$/m)?.[1];
  if (!target) throw new Error("Could not determine the Rust build target");
  const metadata = JSON.parse(
    execFileSync(
      "cargo",
      ["metadata", "--locked", "--format-version", "1", "--filter-platform", target],
      {
        cwd: native,
        encoding: "utf8",
        maxBuffer: 32 * 1024 * 1024,
        stdio: ["ignore", "pipe", "inherit"],
      },
    ),
  );
  const nodes = new Map(metadata.resolve.nodes.map((node) => [node.id, node]));
  const reachable = new Set();
  const pending = [metadata.resolve.root];
  while (pending.length) {
    const id = pending.pop();
    if (reachable.has(id)) continue;
    reachable.add(id);
    for (const dep of nodes.get(id).deps) {
      if (dep.dep_kinds.some(({ kind }) => kind === null)) pending.push(dep.pkg);
    }
  }
  return metadata.packages
    .filter((pkg) => pkg.source && reachable.has(pkg.id))
    .map((pkg) => {
      if (pkg.source !== "registry+https://github.com/rust-lang/crates.io-index")
        throw new Error(`No source archive rule for ${pkg.id}`);
      return {
        name: pkg.name,
        version: pkg.version,
        license: pkg.license ?? (pkg.license_file && `See ${pkg.license_file}`),
        links: [
          `https://crates.io/api/v1/crates/${pkg.name}/${pkg.version}/download`,
          pkg.repository,
        ],
        notes: pkg.authors.length ? [`Crate authors: ${pkg.authors.join(", ")}`] : [],
        texts: rustNotices(pkg),
      };
    });
}

const noticeTexts = new Map();
function section(title, components) {
  const entries = new Set();
  for (const { name, version, license, links, notes, texts } of components) {
    if (!links[0] || !texts.length)
      throw new Error(`Missing licence text or exact source for ${name}@${version}`);
    const header = [
      `${name} ${version} (${license ?? "see licence text below"})`,
      ...links.filter(Boolean).map((link) => `Source: ${link}`),
      ...notes.filter(Boolean),
    ];
    const references = texts.map(([label, content]) => {
      if (!noticeTexts.has(content)) noticeTexts.set(content, noticeTexts.size + 1);
      return `${label}: text ${noticeTexts.get(content)}`;
    });
    const entry = [...header, ...references].join("\n");
    entries.add(entry);
  }
  return `${title}\n${"=".repeat(title.length)}\n\n${[...entries].sort().join("\n\n")}`;
}

const notices = [
  "Pivan third-party notices\nSee LICENSE for Pivan's first-party licence. Third-party components retain their own terms.\n" +
    "Exact upstream source locations are listed for all components, including MPL-2.0 and EPL-2.0 components.\n" +
    "The frontend inventory conservatively covers installed production dependencies, including those Vite may tree-shake.\n" +
    "Build-only lightningcss and development-only eslint-plugin-sonarjs are not shipped.",
  section("Frontend production dependencies (npm)", npmComponents(root, false)),
  section("Native runtime dependency graph (Rust)", rustComponents()),
  section("Bundled Pi and its installed dependencies (npm)", npmComponents(pi, true)),
  section("Bundled Node.js runtime", [bundledNodeComponent()]),
  "Licence and notice texts\n=======================",
  [...noticeTexts].map(([content, id]) => `--- Text ${id} ---\n${content}`).join("\n\n"),
].join("\n\n");
writeFileSync(`${output}.tmp`, `${notices}\n`);
renameSync(`${output}.tmp`, output);
console.log(`Generated ${relative(root, output)}`);
