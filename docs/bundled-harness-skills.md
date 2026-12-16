# Bundled harness skills

Pivan's built-in skills and their relative helpers live in [`src-tauri/harness-skills/`](../src-tauri/harness-skills/),
not the workspace scaffold. [`bundled_skills.rs` → `ASSETS`](../src-tauri/src/bundled_skills.rs)
is the embedded development/production inventory;
[`scaffoldAgents.repo.test.ts`](../src/__tests__/scaffoldAgents.repo.test.ts) checks source/embedding
parity, metadata, reserved names and the prompt-free package contract. Use those owners
rather than maintaining another asset-name list here. Shared guidance also has safety
consumers in [`bundledPromptCorpus.repo.test.ts`](../src/__tests__/bundledPromptCorpus.repo.test.ts)
and [`kanbanDispatcherPrompt.repo.test.ts`](../src/__tests__/kanbanDispatcherPrompt.repo.test.ts);
include them when changing those contracts, before expensive assembly checks.
[`test_reference_docs.py`](../tools/pivan-harness/tests/test_reference_docs.py) checks that bundled skills and prompts name only live harness commands.

**Adoption.** Skill and prompt edits ship in a rebuilt or updated app under the
[runtime delivery boundary](components-overview.md#runtime-dependencies-and-delivery).
New builds do not rewrite existing generations, running sessions, historical
packets, legacy workspace copies or custom resources. Report source, dev-app,
packaged-asset and installed-app evidence separately.

## Read-only browser

Files → Built-ins exposes the current compiled Markdown skill/helper inventory and
GUI prompt templates before any session exists. `list_built_in_assets` and
`read_built_in_asset` share the existing embedded inventories; keys are exact
allowlisted logical identities. Package/context files and unknown, malformed or
path-shaped inputs reject, with no filesystem fallback or materialization. Workspace,
custom/plugin and retained-generation bytes cannot shadow this corpus. Prompt launch
readers remain compatible; viewing preserves literal placeholders. The browser shows
the running build, not proof of which guidance a historical session used.

## Native discovery and authority

Every Pivan working-session start and resume materializes one complete native resource
Pi package under the app's `harness-skills/<content-digest>/` directory. The readable
files are under `.agents/skills/<name>/` inside that generation.

- **Naming.** The digest covers asset paths, bytes, format and runtime guidance. New
  directory names use the first **12 lowercase hex characters** of the unchanged
  SHA-256 digest. Retained legacy 64-character names stay readable; generations are
  never renamed or rewritten.
- **Publication.** Publication uses a private staging directory and an atomic
  no-replace rename; concurrent launches reuse a validated generation.
- **Validation.** Exact current inventory and byte validation detects corruption or a
  truncated-name collision: preserve the existing bytes and fail, never overwrite or
  silently lengthen the name. Missing, changed, extra or symlinked assets fail launch
  with preservation/recovery guidance, never a silent fallback to stale workspace copies.
- **Probes.** Resource-free model/readiness catalog probes neither materialize nor
  prune resources and do not load this package.

**Package precedence.** Pi's plain `--skill` additions load after discovered resources
and cannot establish bundled-name authority. Pivan instead uses Pi's native local
package resource interface, `--extension <native-resource-package>`: CLI package skills
precede discovered and configured skills. The package explicitly declares **zero
executable extensions**, prompts and themes, and twelve skills; the explicit empty arrays
stop conventional package discovery from adding prompts. `--no-extensions` and the
separately explicit Pivan tool-boundary guard remain in force, and unrelated extension
discovery stays disabled.

**Name collisions.** Duplicate built-in skill names emit native collision diagnostics
and the bundled path wins, including against legacy workspace, global and
configured/package copies. Optional non-colliding skills remain available through
normal Pi discovery and project trust. An independently discovered skill that uses a
former built-in name is an ordinary user resource, not an app-owned alias: it is
neither deleted nor blacklisted. Pivan adds no skill installer UI, upstream patch or
resource-loader host. The supported default is the pinned bundled Pi version; a
contributor system-Pi override must independently demonstrate equivalent package
precedence.

**Prompts.** The working-session package ships no app-owned prompts. Independent
custom prompts keep normal Pi discovery and project trust, and GUI command merging
uses generic workspace > RPC > builtin precedence for all names. Legacy
`.agents/commands` files are documentation, not native Pi prompt discovery roots; no
startup path deletes or rewrites them.

### Strict ten-generation retention

Every successful working-session preparation, including reuse, reconciles the cache
to at most **ten published app-owned generations** across both name formats.

- Before a new publication, prune enough to reserve its slot. Keep the generation
  being returned and evict the oldest others, by directory creation time
  (modification time only when creation time is unavailable), then lexical basename
  for ties. Reuse does not refresh age.
- Staging directories and unrelated entries do not count and are not swept;
  non-generation entries are preserved and reported as excluded from the cap. An
  existing oversized cache is reconciled at the next materialization.
- Only recognized direct-child generation names with native package ownership and a
  matching original digest over their **retained** assets/context are eligible. Old
  bytes need not equal today's compiled assets; see [recognized historical inventories](#recognized-historical-inventories).
  A canonical inventory must contain the complete current package, never a mixture of
  old and new names.
- Unrecognized inventories, malformed ownership, corruption or unsafe links are
  preserved and fail preparation for reviewed recovery; nothing is classified
  disposable from a hex name alone.

**Retention ignores session references.** Running and historical or resumed sessions
do not protect a generation. Eviction can break their original helper, read and
preview paths; it does not terminate a process or rewrite session or task history.
Another updated binary can later evict this operation's generation. No live-path
permanence is promised.

**Coordination.** Updated writers coordinate inventory, prune, publication and reuse
with an exclusive lock on the exact real cache directory inode, with a bounded
five-second acquisition. Pruning anchors no-follow, descriptor-relative opens and
unlinks to the locked cache inode and revalidates inventoried device/inode/type and
file metadata. Replacement links are not traversed; newly inserted unknown children
are not swept. Detected replacement, enumeration, coordination or removal failures
fail preparation; earlier removals or a partially removed target cannot be rolled
back. This serializes cooperating updated writers, not arbitrary noncooperating
filesystem mutation. Unmodified older binaries honor neither the lock nor the cap and
can add generations beyond ten: do not claim a global invariant while those writers
are active.

**Damaged generations.** If a generation is damaged or ambiguous, preserve the
remaining bytes for reviewed repair, identify the affected sessions, and restore
reviewed matching assets or prepare a new repaired generation. Do not repeatedly
retry a deterministic damaged inventory. An unchanged reinstall cannot repair
deliberately corrupted retained bytes.

## Recognized historical inventories

The [generation validator](../src-tauri/src/bundled_skills/retention/generation_compat.rs)
recognizes only complete inventory shapes with their original bytes, paths and digest
order. Retired assets are never materialized by the current package.

- Recognized additive inventories may omit `smoke-testing`, `pragmatic-engineering`,
  `ci-design` or the repository-catalog schema helper in the supported order. Fixture
  counts of eight, nine and ten include the retired fleet skill.
- Pre-rename inventories keep the original `rh-epic`, `rh-gh-git`,
  `rh-resolve-conflicts` and `rh-task` paths. Recognized retired assets include the
  hygiene prompt after `package.json` with its matching manifest, the complete five
  fleet assets after `rh-gh-git/SKILL.md`, and `e0001-proposals.md`. A partial set refuses.
- Canonical-name inventories recognize the base set, then `documentation`, then
  `task/task-execution.md`, then `ui-design`, then `task/task-create.md`. A later asset
  without its required predecessor
  or any other missing canonical asset refuses. The current package requires the full
  compiled inventory.

## Reads and optional plugins

Use the advertised native Pi `SKILL.md` location and resolve helpers relative to its
directory, not the process working directory. Resolve historical built-in
`.agents/skills/<name>/...` references the same way.

**Required reads and reuse.** Follow the selected workspace's AGENTS; the
[scaffold baseline](../src-tauri/workspace-scaffold/AGENTS.md#skills-and-guidance)
routes first-use and plugin reads, and [task's reuse rule](../src-tauri/harness-skills/.agents/skills/task/SKILL.md#reusing-loaded-guidance)
owns what counts as a read, including the three complete, advertised files in
[eligible startup context](session-launch-workflows.md#shared-task-guidance), and
when direct reads are required. Compaction or restoration alone proves neither
retention nor loss. Immutable generation identity supports
reuse without a per-turn hash/stat/read preflight or persistent reuse ledger.

Read tracking preserves actual bundled, legacy and custom paths and read-size
metadata; same-name paths are distinct reads. Reuse never synthesizes another
successful-read event.

**Access.** The guard grants read-only file/search-tool access to the exact runtime
skill directory, not its parents or siblings, and no mutation or Bash access. Cockpit
read-file links can preview regular bundled Markdown through the bounded native
preview interface; those tabs are read-only. Retained 12- and 64-character generation
previews keep the same finite allowlist, regular-file and no-symlink restrictions;
package/context files and mutation remain forbidden.

**Plugins.** Optional custom skills and `.agents/skills/plugins.json` belong to the
**selected workspace**. The registry is schema v1 and ordered; an absent or empty
optional tree is valid.

- Resolve plugin paths against the workspace skill tree; required ordered reads
  follow the AGENTS route above.
- Reuse requires usable unchanged baseline and ordered plugin guidance with known
  selected-workspace and registry provenance. Read changed or uncertain registry or
  plugin guidance before acting; baseline retention cannot make unknown workspace or
  plugin state current.
- The targets `rh-epic`, `rh-gh-git`, `rh-resolve-conflicts` and `rh-task` are
  equivalent to `epic`, `gh-git`, `resolve-conflicts` and `task`. Read each matching
  plugin once in registry order even if both targets are listed. Existing registry and
  plugin bytes are not migrated. Unknown targets fail validation.
- Validation accepts extensions of every bundled base while rejecting name
  collisions, malformed entries and paths escaping the selected workspace.
  AGENTS owns plugin precedence and operator overrides.

**Installing a custom skill.** Use the workspace `.agents/skills/<custom-name>/SKILL.md`
or `.pi/skills/` locations, Pi settings resource paths, or `pi install <package> --local`.
Review unfamiliar content and project packages before granting trust. Use a distinct
name: bundled names are reserved. A plugin additionally needs its ordered registry
entry and applicable operator approval; independent skills need no registry entry.

## Initial CLI orientation

[Session startup](session-launch-workflows.md#initial-cli-orientation) supplies
CLI orientation independently of the immutable skill generation. The bundled
[Task command choice](../src-tauri/harness-skills/.agents/skills/task/task-execution.md#task-command-choice)
helper owns on-demand help and refusal handling.

## Skill read routes

Each focused skill owns its subject; its frontmatter description states when to read
it. Ordinary execution uses an established repository recipe, not a full design
reread. Rendered instructions and native discovery prove availability and routing,
not future model compliance.

- [Smoke testing](../src-tauri/harness-skills/.agents/skills/smoke-testing/SKILL.md)
  owns smoke design, evidence and reuse. Its design prerequisite is routed by epic,
  delivery-engineering, task and guided Create; Pivan commands stay in [Dev bridge](dev-bridge.md).
- [CI design](../src-tauri/harness-skills/.agents/skills/ci-design/SKILL.md) owns design-time
  CI selection and measurement. [Epic's target convention](../src-tauri/harness-skills/.agents/skills/epic/SKILL.md#repository-catalog-ci-targets)
  owns advisory targets and Optimize CI intake, separate from saved CI admission setup.
- [Pragmatic engineering](../src-tauri/harness-skills/.agents/skills/pragmatic-engineering/SKILL.md)
  supplies design alternatives, not enforcement or check-removal authority.
- [UI design](../src-tauri/harness-skills/.agents/skills/ui-design/SKILL.md) owns the
  general UI design and copy default for any repository; a repository's own UI guidance
  adds to or overrides it. Guided Create and the Kanban dispatcher route UI work to both;
  Pivan's own additions are in [UI design and copy](ui-design-and-copy.md#ui-design-and-copy).
- **Task execution.** The [task entry](../src-tauri/harness-skills/.agents/skills/task/SKILL.md)
  keeps the frequent run and completion contract. Its action-specific headings
  require only the applicable section of [execution details](../src-tauri/harness-skills/.agents/skills/task/task-execution.md).
  Existing entry anchors remain routes, not copies of the moved rules. The helper
  is part of the same compiled, browsable resource generation; it is not a startup preload.
- **Task formation.** The [task creation helper](../src-tauri/harness-skills/.agents/skills/task/task-create.md#intent-first-engineering-formation)
  owns proportionate intent assessment, responsibility placement and clarification of
  unresolved material choices before specification. Shared guided Create blocks route
  both direct and compiled launch prompts there, then to whole-packet reconciliation.
- [Documentation](../src-tauri/harness-skills/.agents/skills/documentation/SKILL.md)
  owns authoring, placement, history and size; AGENTS, task and guided Create route
  its preread. It adds no checker or gate.
- [Task-state friction capture](../src-tauri/harness-skills/.agents/skills/task/task-state.md#0-friction--learning-scan-mandatory)
  owns record-only sweeps. Explicit wrench/friction intake instead uses ordinary
  [task creation](../src-tauri/harness-skills/.agents/skills/task/task-create.md#create-a-new-task).
- **Smoke resources.** `task` carries the cross-epic smoke/resource contract:
  tool-resolved evidence and disposable paths, identity-verified artifact reuse and
  isolated mutable build state. [Task scratch](task-scratch.md#explicit-recovery-and-disposable-categories)
  owns the shared technical protocols; [operator-specific agreements](task-scratch.md#temporary-explicit-request-clean-scratches-agreement)
  stay with their approval records. Pivan's compiler-output exception is described in
  [development/testing](development-testing.md#checkout-local-compiler-reuse-and-admission).
- **Retained task files.** Task guidance routes retained task inputs and outputs to
  the selected primary workspace's artifacts; [workspace artifacts](workspace-artifacts.md)
  owns storage, copy integrity and the temporary guided Create screenshot rule.

## Resource regression fixture

After `npm run bundled-pi:prepare`, run:

```bash
npm run smoke:bundled-skills -- /absolute/task-scratch/fresh-resource-fixture
```

The pinned native loader fixture checks all twelve skill paths/bytes against global,
workspace, configured and package collisions; preserves custom/plugin and legacy
bytes; and verifies zero executable extensions, no app-owned prompts and
resource-free probes. It also proves that an independent same-name custom prompt is
still discovered and that legacy command documentation is untouched. It uses a fresh
isolated HOME and refuses to overwrite an existing fixture. An optional second
argument selects a real materialized package from the dev-app smoke. This
resource-only SDK fixture is not a production SDK host, provider authentication
proof, real GUI read smoke or packaged-app evidence.

## Compatibility, migration and rollback

**Cache.** Bundled-cache retention is the strict ten-generation policy above, not
permanent retention. Old contexts and transcripts are not rewritten. Rollback to an
older binary may create long names again but cannot restore evicted generations or
their old paths. A damaged or ambiguous generation follows
[Damaged generations](#strict-ten-generation-retention) above; never fall back to
legacy workspace skills.

**Workspace copies.** Fresh workspaces seed only the optional plugin registry, not
built-in copies. Workspace recognition and harness validation do not require a local
skills tree or `.agents/commands`. Existing built-in copies, custom skills and
registry bytes are **preserved byte-for-byte**: launch never rewrites, backs up,
removes or relocates tracked workspace content. Name-only deletion and recursive
backup discovery are not permitted. Guidance can point to advertised locations while
preserving copies for old apps that still advertise workspace paths.

## Retiring legacy workspace copies

Retire built-in copies under `.agents/skills/` and the old `.agents/commands/rh-hygiene.md`
only in an explicit, reversible workspace PR:

1. Verify the new runtime's advertised, readable built-ins, plugins and Resume behavior.
2. Review each path. Preserve changed bytes in a reviewed location outside every active
   skill-discovery root, including configured and package roots. Git history alone is
   not permission to discard unknown customizations.
3. Keep paths used by old apps or running sessions; do not bulk-rewrite historical
   packets or mutable custom prompts.
4. Review the staged moves or deletions and validation in the PR. Record backup paths
   and restore them before rolling back to an app that requires the copies.

## Scaffold ownership and drift

Fixed built-in GUI prompts are compiled from `src-tauri/harness-prompts/`, with no
workspace override or runtime filesystem fallback. New workspaces receive no built-in
prompt seeds. Legacy and custom `.agents/prompts` files remain untouched and are
informational extras, not required scaffold drift. The optional skill registry is a
mutable seed. Scaffold drift still protects `AGENTS.md` and `.gitignore`; missing or
changed legacy skill or command copies are not required drift. Do not infer scaffold
ownership from historical workspace paths.

Confirmed **Create new workspace** also creates the Git-ignored `scratch.noindex/`
root with an exclusive, no-follow `.gitkeep` seed, and empty Git-ignored `artifacts/`
and hidden `.tools/` roots with the same exclusive, no-follow creation
([shared local resources](workspace-artifacts.md#shared-local-resources)). Unsafe scratch paths, seed collisions
and I/O failures return a creation error and retain earlier scaffold artifacts.
Clone/open/select do not backfill the scaffold seed. See [task scratch](task-scratch.md)
for the root and its retention contract.

Rollback of a prompt or scaffold change requires a reviewed source revert and a
rebuilt older runtime; a prompt-free workspace may need that older runtime's matching
scaffold restored before using its editable-prompt behavior. Never automatically
restore, overwrite or delete legacy files.

For scaffold, manifest or startup-drift changes, audit the explicitly selected
workspace from the source checkout before edits:

```bash
python3 scripts/check_workspace_scaffold_drift.py --workspace-root /absolute/selected/workspace --scaffold-root src-tauri/workspace-scaffold
python3 scripts/check_workspace_scaffold_drift.py --check-manifest
```

Review and validate the source baseline first, then align only the selected workspace,
when authorized and needed, in a separate worktree/PR. Rerun drift: required drift
must be zero or explicitly classified; extras and seed variance remain informational.
Shared workspace guidance has separate ownership. Apply [guidance adoption](#bundled-harness-skills)
and the [explicit production-verification route](contributor-setup.md#explicit-local-production-verification)
for packaged/scaffold behavior; docs or policy alignment alone needs no install.
This does not authorize multi-workspace sync.
