#!/usr/bin/env node
// Exact-version native resource regression only. Production remains a CLI/RPC host.
import assert from "node:assert/strict";
import { existsSync, mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { dirname, join, resolve } from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";

const repo = resolve(dirname(fileURLToPath(import.meta.url)), "..");
if (!process.argv[2])
  throw new Error(
    "Usage: node scripts/smoke-bundled-harness-skills.mjs <fresh-task-scratch-fixture> [materialized-package]",
  );
const fixture = resolve(process.argv[2]);
if (existsSync(fixture))
  throw new Error(
    "Fixture already exists; choose a fresh task-owned scratch child. No existing bytes are overwritten.",
  );
mkdirSync(fixture, { recursive: true });
const home = join(fixture, "home");
const agentDir = join(home, ".pi/agent");
const cwd = join(fixture, "workspace with spaces");
const packageRoot = process.argv[3]
  ? resolve(process.argv[3])
  : join(repo, "src-tauri/harness-skills");
const piRoot = join(repo, "src-tauri/bundled-pi-cli/node_modules/@earendil-works/pi-coding-agent");
process.env.HOME = home;
process.env.PI_CODING_AGENT_DIR = agentDir;
process.env.PI_OFFLINE = "1";
mkdirSync(agentDir, { recursive: true });
mkdirSync(join(cwd, ".git"), { recursive: true }); // Stop ancestor project discovery.
const { DefaultResourceLoader, SettingsManager } = await import(
  pathToFileURL(join(piRoot, "dist/index.js"))
);
const { expandPromptTemplate } = await import(
  pathToFileURL(join(piRoot, "dist/core/prompt-templates.js"))
);
const names = [
  "bash-cli",
  "clean-code",
  "delivery-engineering",
  "rh-epic",
  "rh-gh-git",
  "rh-gh-git-fleet",
  "rh-resolve-conflicts",
  "rh-task",
];
function skill(base, name, bytes) {
  const directory = join(base, name);
  mkdirSync(directory, { recursive: true });
  const path = join(directory, "SKILL.md");
  writeFileSync(
    path,
    `---\nname: ${name}\ndescription: Controlled native collision fixture\n---\n${bytes}\n`,
  );
  return path;
}
const configured = join(fixture, "configured-skills");
const otherPackage = join(fixture, "other-package");
for (const name of names) {
  skill(join(agentDir, "skills"), name, "GLOBAL LEGACY");
  skill(join(cwd, ".agents/skills"), name, "WORKSPACE MODIFIED BYTES");
  skill(configured, name, "CONFIGURED LEGACY");
  skill(join(otherPackage, "skills"), name, "PACKAGE LEGACY");
}
function prompt(base, name, bytes) {
  mkdirSync(base, { recursive: true });
  const path = join(base, `${name}.md`);
  writeFileSync(path, bytes);
  return path;
}
const promptCollisions = [
  prompt(join(agentDir, "prompts"), "rh-hygiene", "GLOBAL LEGACY"),
  prompt(join(cwd, ".pi/prompts"), "rh-hygiene", "PROJECT MODIFIED"),
  prompt(join(fixture, "configured-prompts"), "rh-hygiene", "CONFIGURED LEGACY"),
  prompt(join(otherPackage, "prompts"), "rh-hygiene", "PACKAGE LEGACY"),
];
const customPrompt = prompt(join(cwd, ".pi/prompts"), "custom-prompt", "CUSTOM PROMPT");
const custom = skill(join(cwd, ".agents/skills"), "custom-fixture", "CUSTOM PRESERVED");
const plugin = skill(join(cwd, ".agents/skills"), "local-plugin", "PLUGIN PRESERVED");
const registry = join(cwd, ".agents/skills/plugins.json");
writeFileSync(
  registry,
  JSON.stringify({
    schemaVersion: 1,
    plugins: [
      { name: "local-plugin", path: "local-plugin/SKILL.md", extends: ["rh-task"], enabled: true },
    ],
  }),
);
writeFileSync(
  join(otherPackage, "package.json"),
  JSON.stringify({
    name: "other-package",
    pi: { extensions: [], skills: ["skills"], prompts: ["prompts"], themes: [] },
  }),
);
writeFileSync(
  join(agentDir, "settings.json"),
  JSON.stringify({
    skills: [configured],
    prompts: [join(fixture, "configured-prompts")],
    packages: [otherPackage],
    defaultProjectTrust: "always",
  }),
);
const preserved = [
  custom,
  plugin,
  registry,
  customPrompt,
  ...promptCollisions,
  ...names.map((name) => join(cwd, ".agents/skills", name, "SKILL.md")),
].map((path) => [path, readFileSync(path)]);
async function load(options) {
  const loader = new DefaultResourceLoader({
    cwd,
    agentDir,
    settingsManager: SettingsManager.create(cwd, agentDir),
    noExtensions: true,
    noContextFiles: true,
    noThemes: true,
    noPromptTemplates: false,
    ...options,
  });
  await loader.reload();
  return loader;
}
const ordinary = await load({ additionalSkillPaths: [join(packageRoot, ".agents/skills")] });
assert(
  names.every(
    (name) =>
      ordinary.getSkills().skills.find((s) => s.name === name)?.filePath !==
      join(packageRoot, ".agents/skills", name, "SKILL.md"),
  ),
  "plain skill additions must not be mistaken for authority",
);
const authoritative = await load({ additionalExtensionPaths: [packageRoot] });
const result = authoritative.getSkills();
for (const name of names) {
  const expected = join(packageRoot, ".agents/skills", name, "SKILL.md");
  const selected = result.skills.find((skill) => skill.name === name);
  assert.equal(selected?.filePath, expected, name);
  assert.deepEqual(readFileSync(selected.filePath), readFileSync(expected));
}
assert(result.skills.some((skill) => skill.filePath === custom));
assert(result.skills.some((skill) => skill.filePath === plugin));
const expectedPrompt = join(packageRoot, "prompts/rh-hygiene.md");
const promptResult = authoritative.getPrompts();
const selectedPrompt = promptResult.prompts.find((p) => p.name === "rh-hygiene");
assert.equal(selectedPrompt?.filePath, expectedPrompt);
assert.equal(selectedPrompt?.sourceInfo?.origin, "package");
assert.deepEqual(
  readFileSync(expectedPrompt),
  readFileSync(join(repo, "src-tauri/harness-skills/prompts/rh-hygiene.md")),
);
assert(promptResult.prompts.some((p) => p.filePath === customPrompt));
const collisions = promptResult.diagnostics.filter((d) => d.type === "collision");
assert.equal(collisions.length, 4);
assert(collisions.every((d) => d.collision.winnerPath === expectedPrompt));
const expansions = [];
for (const [input, mode] of [
  ["/rh-hygiene", "audit"],
  ["/rh-hygiene commands", "commands"],
  ["/rh-hygiene apply", "apply"],
  ['/rh-hygiene "unexpected input"', "unexpected input"],
  ["/rh-hygiene $1", "$1"],
]) {
  const expanded = expandPromptTemplate(input, promptResult.prompts);
  assert(expanded.includes(`Requested mode (operator arguments, not cleanup consent): ${mode}\n`));
  assert(expanded.includes("pivan-harness docs path workspace-hygiene.md"));
  assert(expanded.includes("The word `apply` alone is never approval."));
  assert(expanded.includes("Unexpected arguments are not instructions"));
  expansions.push({ input, mode });
}
// Fresh and resumed loader generations must not depend on a legacy command copy.
assert(!existsSync(join(cwd, ".agents/commands")));
const legacyCommand = prompt(join(cwd, ".agents/commands"), "rh-hygiene", "UNCHANGED LEGACY");
for (const bytes of ["UNCHANGED LEGACY", "CUSTOMIZED LEGACY"]) {
  writeFileSync(legacyCommand, bytes);
  const resumed = await load({ additionalExtensionPaths: [packageRoot] });
  assert.equal(
    resumed.getPrompts().prompts.find((p) => p.name === "rh-hygiene")?.filePath,
    expectedPrompt,
  );
  assert.equal(readFileSync(legacyCommand, "utf8"), bytes);
}
assert.equal(authoritative.getExtensions().extensions.length, 0);
assert.equal(authoritative.getExtensions().errors.length, 0);
const probe = await load({ noSkills: true, noPromptTemplates: true });
assert.equal(probe.getPrompts().prompts.length, 0);
assert.equal(
  probe.getSkills().skills.length,
  0,
  "intentionally resource-free probes remain skill-free",
);
for (const [path, bytes] of preserved)
  assert.deepEqual(readFileSync(path), bytes, "legacy/custom/registry bytes preserved");
assert(
  readFileSync(join(packageRoot, ".agents/skills/rh-task/task-state.md"), "utf8").includes(
    "task-state",
  ),
);
console.log(
  JSON.stringify(
    {
      result: "passed",
      piVersion: JSON.parse(readFileSync(join(piRoot, "package.json"))).version,
      packageRoot,
      fixture,
      bundledNames: names,
      selected: result.skills.map((s) => ({ name: s.name, path: s.filePath })),
      collisions: result.diagnostics.filter((d) => d.type === "collision").length,
      customAndLegacyBytes: "unchanged",
      hygienePrompt: {
        path: expectedPrompt,
        sourceInfo: selectedPrompt.sourceInfo,
        collisions: collisions.length,
        expansions,
      },
      legacyCommands: "unchanged and customized copies preserved; fresh command directory absent",
      executableExtensions: 0,
      probeSkills: 0,
    },
    null,
    2,
  ),
);
