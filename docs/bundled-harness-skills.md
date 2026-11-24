# Bundled harness skills

Pivan's built-in skills and their relative helpers live in [`src-tauri/harness-skills/`](../src-tauri/harness-skills/),
not the workspace scaffold. [`bundled_skills.rs` → `ASSETS`](../src-tauri/src/bundled_skills.rs)
is the embedded development/production inventory;
[`scaffoldAgents.test.ts`](../src/__tests__/scaffoldAgents.test.ts) checks source/embedding
parity, metadata, reserved names and the prompt-free package contract. Use those owners
rather than maintaining another asset-name list here. Shared guidance also has safety
consumers in [`bundledPromptCorpus.test.ts`](../src/__tests__/bundledPromptCorpus.test.ts)
and [`kanbanDispatcherPrompt.test.ts`](../src/__tests__/kanbanDispatcherPrompt.test.ts);
include them when changing those contracts, before expensive assembly checks.

This page states the rules in force. Retired assets, historical generation inventories
and the procedure for retiring legacy workspace copies are in
[Bundled skills: legacy and history](bundled-harness-skills-legacy.md).

**Adoption.** Skill and prompt edits ship only in a rebuilt or updated app. A source
merge changes the next compatible build; it does not update installed generations,
running sessions, historical packets, legacy workspace copies or custom resources, and
it authorizes no install, restart, rollout or cleanup. Report source, dev-app,
packaged-asset and installed-app evidence separately.

<a id="read-only-browser-t1708"></a>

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
executable extensions**, prompts and themes, and eleven skills; the explicit empty arrays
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
  bytes need not equal today's compiled assets; the finite set of recognized older
  inventories is listed in [legacy and history](bundled-harness-skills-legacy.md#recognized-historical-inventories).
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

## Reads and optional plugins

Use the advertised native Pi `SKILL.md` location and resolve helpers relative to its
directory, not the process working directory. Resolve historical built-in
`.agents/skills/<name>/...` references the same way.

**First use and reuse.** On first use, genuinely read required `task` and
`task-state.md` guidance with the read tool; discovery does not count. A prior
skill/helper read satisfies a prerequisite only while its content remains usable and
unchanged in current context.

- Ordinary replies, handoffs, replay and actual Resume are not reread triggers.
  Compaction or restoration alone proves neither retention nor loss.
- Read required guidance that is missing, truncated, summary-only, changed or of
  uncertain freshness before the action that needs it, rather than blindly reloading
  every skill.
- A changed bundled generation or applicable mutable guidance requires renewed reads.
  Immutable generation identity supports reuse without a per-turn hash/stat/read
  preflight or a persistent reuse ledger.
- This is guidance reuse, not task-state reuse: refresh the applicable
  checklist/spec/trace, current controls, gates, Stop/Pause and ownership, and execute
  required sweeps even when their instructions remain loaded.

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

- On first loading a bundled base, explicitly read the workspace registry, then the
  enabled matching plugin `SKILL.md` files in registry order. Resolve plugin paths
  against the workspace skill tree.
- Reuse requires usable unchanged baseline and ordered plugin guidance with known
  selected-workspace and registry provenance. Read changed or uncertain registry or
  plugin guidance before acting; baseline retention cannot make unknown workspace or
  plugin state current.
- The targets `rh-epic`, `rh-gh-git`, `rh-resolve-conflicts` and `rh-task` are
  equivalent to `epic`, `gh-git`, `resolve-conflicts` and `task`. Read each matching
  plugin once in registry order even if both targets are listed. Existing registry and
  plugin bytes are not migrated. Unknown targets fail validation.
- Plugins add guidance; the bundled skill wins conflicts unless the operator
  explicitly overrides. Validation accepts extensions of every bundled base while
  rejecting name collisions, malformed entries and paths escaping the selected workspace.

**Installing a custom skill.** Use the workspace `.agents/skills/<custom-name>/SKILL.md`
or `.pi/skills/` locations, Pi settings resource paths, or `pi install <package> --local`.
Review unfamiliar content and project packages before granting trust. Use a distinct
name: bundled names are reserved. A plugin additionally needs its ordered registry
entry and applicable operator approval; independent skills need no registry entry.

## Initial CLI orientation

The shared appended working-session context instructs one initial inspection of
`pivan-harness --help` before selecting operational harness commands in each new
LLM session, including guided creation and task execution. Ordinary turns, task
switches, Resume of the same session and compaction alone do not require repeating
it; a new session on a previously visited task does. Later command-specific help
is demand-driven. Required skill/plugin reads and independent action gates remain
unchanged; command discovery grants no execution authority. Failed or unavailable
help retains its actual error and the affected action's blocker routing, never
guessed commands or an implicit installation or patch.

This is instruction-level orientation, not native help execution, admission state
or proof of model compliance. New context bytes create a new immutable generation.

## Skill read routes

Each focused skill owns its subject; its frontmatter description states when to read
it. Ordinary execution uses an established repository recipe, not a full design
reread. Rendered instructions and native discovery prove availability and routing,
not future model compliance.

- **`smoke-testing`** owns reusable risk selection, evidence levels, quiet versus
  presented execution, isolation, artifact identity and reuse, and bounded diagnosis.
  Read it before a new epic establishes its validation/smoke approach, and when smoke
  coverage, tooling or strategy is established or materially changed (including a
  missing recipe). `epic`, `delivery-engineering`, `task` and the guided Create body
  carry this prerequisite. Exact commands stay in repository recipes; for Pivan,
  [Dev bridge](dev-bridge.md).
- **[`ci-design`](../src-tauri/harness-skills/.agents/skills/ci-design/SKILL.md)** owns
  budget-first, risk-selected CI layers, honest complete-run measurement and measured
  parallelism. Read it when establishing or materially changing CI, including
  Optimize CI. [epic's convention](../src-tauri/harness-skills/.agents/skills/epic/SKILL.md#repository-catalog-ci-targets)
  owns advisory free-text targets in the epic's repository catalog, separate from
  saved CI admission setup; Optimize CI uses those targets and asks the operator when
  they are absent. There is no universal time/cost default or budget gate.
- **`pragmatic-engineering`** recognizes speculative architecture, hidden product
  policy and tests that preserve the wrong behavior, and supplies simpler
  alternatives. It is not an enforcement workflow or permission to remove checks.
  `clean-code` and `delivery-engineering` link to it and keep their own ownership.
- **Task execution.** The [task entry](../src-tauri/harness-skills/.agents/skills/task/SKILL.md)
  keeps the frequent run and completion contract. Its action-specific headings
  require only the applicable section of [execution details](../src-tauri/harness-skills/.agents/skills/task/task-execution.md).
  Existing entry anchors remain routes, not copies of the moved rules. The helper
  is part of the same compiled, browsable resource generation; it is not a startup preload.
- **Task formation.** The [task creation helper](../src-tauri/harness-skills/.agents/skills/task/task-lifecycle.md#intent-first-engineering-formation)
  owns proportionate intent assessment, responsibility placement and clarification of
  unresolved material choices before specification. Shared guided Create blocks route
  both direct and compiled launch prompts there, then to whole-packet reconciliation.
- **[`documentation`](../src-tauri/harness-skills/.agents/skills/documentation/SKILL.md)**
  owns where written knowledge goes, suggested sizes for each kind of document and
  task-packet file, and how a changed rule is written down. Read it before writing
  or changing docs, skills, prompts, `AGENTS.md`, epic guidance or a task packet;
  the workspace `AGENTS.md`, `task` and the guided Create body carry that trigger.
  It is authoring guidance with no checker or gate.
- **Friction.** `task/task-state.md` owns qualification and record-only task-local
  friction capture, regardless of severity or recurrence. Sweeps neither publish work
  nor interrupt implementation for improvement approval. Explicit wrench or
  friction-scan intake evaluates evidence, ownership and duplicates and uses ordinary
  complete Not started creation; `documentation` owns the choice of layer for a remedy.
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

The pinned native loader fixture checks all eleven skill paths/bytes against global,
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
removes or relocates tracked workspace content, and no name-only deletion or recursive
backup discovery is permitted. Native authoritative selection makes this repeatable
without a destructive startup migration.

The maintained workspace can align its guidance to advertised locations while keeping
legacy copies: an old Pivan advertises workspace locations, a new Pivan advertises
bundled ones. Retiring legacy copies is an explicit, reversible workspace PR, never a
background app action; follow the [retirement procedure](bundled-harness-skills-legacy.md#retiring-legacy-workspace-copies).

## Scaffold ownership and drift

Fixed built-in GUI prompts are compiled from `src-tauri/harness-prompts/`, with no
workspace override or runtime filesystem fallback. New workspaces receive no built-in
prompt seeds. Legacy and custom `.agents/prompts` files remain untouched and are
informational extras, not required scaffold drift. The optional skill registry is a
mutable seed. Scaffold drift still protects `AGENTS.md` and `.gitignore`; missing or
changed legacy skill or command copies are not required drift. Do not infer scaffold
ownership from historical workspace paths.

Confirmed **Create new workspace** also creates an empty, Git-ignored
`tmp/.metadata_never_index` using exclusive, no-follow scratch materialization.
This is a best-effort macOS Spotlight hint, not a guarantee of exclusion or reduced
CPU use. It is not an embedded owned asset or a workspace-root marker. Unsafe tmp
paths, marker collisions and I/O failures return a creation error and retain earlier
scaffold artifacts. Clone/open/select do not backfill or repair this marker; existing
workspaces require a separately authorized addition.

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
Shared workspace guidance has separate ownership. Normal operators receive packaged
or scaffold behavior through a separately authorized matching installer; contributor
rebuild/relaunch uses install-prod/launch-prod only when explicitly authorized.
Docs or policy alignment alone needs no install. No multi-workspace sync, legacy
restoration or deletion, or operator-app restart is implied.
