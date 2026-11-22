# Bundled harness skills

Pivan's built-ins and relative helpers live in [`src-tauri/harness-skills/`](../src-tauri/harness-skills/),
not the workspace scaffold. [`bundled_skills.rs` → `ASSETS`](../src-tauri/src/bundled_skills.rs)
is the embedded development/production inventory;
[`scaffoldAgents.test.ts`](../src/__tests__/scaffoldAgents.test.ts) checks source/embedding
parity, metadata, reserved names and the prompt-free package contract. Use those owners
rather than maintaining another asset-name list here. Shared guidance also has safety
consumers in [`bundledPromptCorpus.test.ts`](../src/__tests__/bundledPromptCorpus.test.ts)
and [`kanbanDispatcherPrompt.test.ts`](../src/__tests__/kanbanDispatcherPrompt.test.ts);
include them when changing those contracts, before expensive assembly checks.

## Read-only browser (T1708)

Files → Built-ins exposes the current compiled Markdown skill/helper inventory and
GUI prompt templates before any session exists. `list_built_in_assets` and
`read_built_in_asset` share the existing embedded inventories; keys are exact
allowlisted logical identities. Package/context files and unknown, malformed or
path-shaped inputs reject, with no filesystem fallback or materialization. Workspace,
custom/plugin and retained-generation bytes cannot shadow this corpus. Prompt launch
readers remain compatible; viewing preserves literal placeholders. The browser shows
the running build, not proof of which guidance a historical session used.

## Native discovery and authority

All Pivan working-session starts and resumes materialize one complete native resource
Pi package under the app's `harness-skills/<content-digest>/` directory. Actual
readable files remain under `.agents/skills/<name>/` inside that generation.
The digest includes asset paths, bytes, format and runtime guidance. New directory
names use the first **12 lowercase hex characters** of the unchanged SHA-256 digest.
Retained legacy 64-character names remain readable; generations are never renamed
or rewritten. Exact current inventory/byte validation detects corruption or a
truncated-name collision: preserve the existing bytes and fail, never overwrite
or silently lengthen the name. Publication uses a private staging directory and
atomic no-replace rename; concurrent updated launches reuse a validated generation.
Missing, changed, extra or symlinked assets fail launch with preservation/recovery
guidance, never silent fallback to stale workspace copies.

### Strict ten-generation retention

Every successful working-session preparation, including reuse, reconciles this
cache to at most **ten published app-owned generations** across both name formats.
Before new publication, prune enough to reserve its slot. Keep the generation being
returned and evict the oldest others, using directory creation time (modification
time only when creation time is unavailable), then lexical basename for ties.
Reuse does not refresh age. Staging and unrelated entries do not count and are not
swept. Existing oversized caches are reconciled at the next materialization.

**Migration warning:** retention deliberately ignores running and historical/resumed
session references. Eviction can break their original helper, read and preview
paths; it does not terminate a process or rewrite session/task history. Another
updated binary can later evict this operation's generation. No live-path permanence
is promised. The working-session start/resume materialization route is unchanged;
resource-free model/readiness probes still do not materialize or prune resources.

Updated writers coordinate inventory/prune/publication/reuse with an exclusive lock
on the exact real cache directory inode, with a bounded five-second acquisition.
Only recognized direct-child generation names with native package ownership and a
matching original digest over their **retained** assets/context are eligible; old
bytes need not equal today's compiled assets. Known historical inventories may omit the later `smoke-testing`,
`pragmatic-engineering` and `ci-design` assets in addition order; current validation
requires all three. Historical inventories may also omit the later repository-catalog
schema helper; the current package embeds and requires that helper. Historical eight/nine/ten fixture labels include the retired
fleet skill and are not today's current skill count. Retained digest verification still binds the original bytes. The finite historical inventory also recognizes the retired
`prompts/rh-hygiene.md` in its original digest position after `package.json`, using
retained bytes/context and the matching historical manifest. The current inventory
never includes or materializes it. The organisation-specific `rh-gh-git-fleet` skill
and its four helpers were retired after 0.4.0 (T1736). Older generations, which
always contain all five assets right after `rh-gh-git/SKILL.md`, stay recognized for
retention; a partial set fails closed. The current inventory never materializes them.
Generic release and branch-protection techniques moved into `gh-git`. The four current identities are `epic`, `gh-git`, `resolve-conflicts` and `task` (formerly `rh-epic`, `rh-gh-git`, `rh-resolve-conflicts` and `rh-task`). Pre-rename inventories keep their original paths and digest order; canonical inventories must contain the complete current package, never an old/new mixture. Unrecognized inventories, malformed ownership, corruption or unsafe
links are preserved and fail preparation for reviewed recovery rather than being
classified disposable from a hex name alone. Non-generation entries are preserved
and reported as excluded from the cap.

Pruning anchors no-follow, descriptor-relative opens/unlinks to the locked cache
inode and revalidates inventoried device/inode/type and file metadata. Replacement
links are not traversed; newly inserted unknown children are not swept. Detected
replacement, enumeration, coordination or removal failures fail preparation; earlier
removals or a partially removed target cannot be rolled back. This serializes
cooperating updated writers, not arbitrary noncooperating filesystem mutation.
Unmodified older binaries do not honor the lock/cap and can add generations beyond
ten: do not claim a global invariant while those writers are active.

If a generation is damaged or ambiguous, preserve remaining bytes for reviewed
repair, identify affected sessions and restore reviewed matching assets or prepare
a new repaired generation. Do not repeatedly retry a deterministic damaged inventory.
An unchanged reinstall cannot repair deliberately corrupted retained bytes. Source
merge does not install this policy or authorize live-cache cleanup, install or restart.

Pi 0.87.1's plain `--skill` additions load after discovered resources and cannot
establish bundled-name authority. Pivan instead uses Pi's native local package
resource interface, `--extension <native-resource-package>`. CLI package skills precede
discovered/configured skills. The package explicitly declares **zero executable
extensions**, prompts and themes, and ten skills. Explicit empty resource arrays
prevent conventional package discovery from adding prompts. `--no-extensions` and the separately explicit
Pivan tool-boundary guard remain in force; unrelated extension discovery stays
disabled. Model/readiness catalog probes do not load this working-session package.

Duplicate built-in skill names emit native collision diagnostics: the bundled path wins,
including against legacy workspace, global and configured/package copies. Optional
non-colliding skills remain available through normal Pi discovery and project
trust. Independently discovered old-name skills remain ordinary user resources, not
app-owned aliases; the rename neither deletes nor blacklists them. Pivan adds no skill installer UI, upstream patch or resource-loader host.
The supported default is the pinned bundled Pi version; a contributor system-Pi
override must independently demonstrate equivalent package precedence.

## Retired hygiene prompt

The working-session package no longer ships `/rh-hygiene`. Fresh and resumed
resource loading still attaches the bundled skills, with no app-owned prompts.
Older installed binaries and retained sessions may still expose their old prompt;
source delivery does not remove installed resources or rewrite generations.

Independent custom prompts, including a same-name `/rh-hygiene`, retain normal Pi
discovery and project trust. This is not a name blacklist. GUI command merging uses
generic workspace > RPC > builtin precedence for all names. Legacy
`.agents/commands` files remain documentation, not native Pi prompt discovery roots;
no startup path deletes or rewrites them.

Shared cleanup consumers remain available independently: `pivan-harness
worktree-audit`, `pivan-harness dev-process-audit` (see their `--help`) and automatic
safe stale dev-process cleanup. Their interfaces, approval and
eligibility rules are unchanged; prompt retirement authorizes no real cleanup.

## Initial CLI orientation

The shared appended working-session context instructs one initial inspection of
`pivan-harness --help` before selecting operational harness commands in each new
LLM session, including guided creation and task execution. Ordinary turns, task
switches, Resume of the same session and compaction alone do not require repeating
it; a new session on a previously visited task does. Later command-specific help
is demand-driven. Required skill/plugin reads and independent action gates remain
unchanged; command discovery grants no execution authority. Failed/unavailable help
retains its actual error and existing affected-action blocker routing, never guessed
commands or an implicit installation/patch.

This is instruction-level orientation, not native help execution, admission state
or proof of model compliance. Working-session attachment and resource-free probes
are unchanged. New context bytes create a new immutable generation; old sessions,
legacy copies and installed generations are not rewritten. Packaged adoption needs
a later compatible app build/install; source delivery authorizes no install/restart.

## Shared resource guidance

App-owned task carries the concise cross-epic smoke/resource contract, including E0005: tool-resolved evidence/disposable paths, identity-verified artifact reuse, isolated mutable build state, explicit toolchain-local exceptions and truthful evidence/disposition. Source [task scratch](task-scratch.md#explicit-recovery-and-disposable-categories) owns detailed protocols and the temporary explicit-request-only cleanup agreement. Pivan's concrete compiler-output exception shares the verified source worktree's `src-tauri/target` across supported validation/build/managed smoke, with Cargo freshness checks and cooperative same-worktree writer/run admission; it does not change runtime/evidence categories or cleanup authority. Source delivery does not update installed helpers/generations, historical packets or legacy workspace skill copies.

## Smoke-design read routes

The focused `smoke-testing` skill owns reusable risk selection, evidence levels,
quiet versus presented execution, isolation, artifact identity/reuse, readiness versus
behavior, capture/inspection limits, precise evidence/N/A and bounded diagnosis.
Exact commands remain repository/task recipes (for Pivan, [Dev bridge](dev-bridge.md)).

Before a new epic establishes its validation/smoke approach, explicitly read the
advertised `smoke-testing/SKILL.md`; epic, delivery-engineering and both direct and
compiled guided Create bodies carry this prerequisite. Establishing or materially
adjusting smoke coverage, tooling or strategy also requires that read, including
existing-epic intake and missing-recipe design via task/delivery-engineering.
Ordinary execution reads/uses its established applicable recipe, not full design for
every run or all engineering intake. Non-software concerns can be explicitly N/A;
docs/nonvisual work can use stronger textual evidence with justified screenshot N/A.

The reuse and ordered-plugin rules below apply. Rendered instructions and native
resource selection demonstrate availability/routing, not future model compliance.
This additive asset is optional only for recognized historical inventories; current
materialization requires it exactly and preserves fail-closed validation. A source
merge changes the next compatible build, not installed generations or existing
session instructions. No install/restart/rollout, legacy rewrite or selected-workspace
policy alignment is implied; any shared E0001 alignment is separately owned.

## CI-design read routes

The focused [ci-design skill](../src-tauri/harness-skills/.agents/skills/ci-design/SKILL.md)
owns budget-first, risk-selected CI layers, honest complete-run measurement and
measured parallelism. Read it when establishing or materially changing CI, including
Optimize CI and applicable new-epic CI design. delivery-engineering, epic, task
and the shared guided Create body route that read; both prompt renderers use the
same body. Ordinary runs use established recipes without a full-design preread or
new targets questionnaire. Reuse and ordered-plugin rules below still apply.

[epic's convention](../src-tauri/harness-skills/.agents/skills/epic/SKILL.md#repository-catalog-ci-targets)
owns advisory free-text targets in the epic's repository catalog, separate from
saved CI admission setup. Optimize CI uses those repository-selected targets and
asks the operator when absent; no universal time/cost default or budget gate is
introduced. delivery-engineering retains validation sequencing and capacity judgment;
smoke-testing retains smoke design. Semantic scenario review remains separate from
packaging/routing tests: discovery proves availability, not future compliance or
installed adoption. Current materialization requires the new asset exactly;
recognized historical generations without it retain their original bytes/digest.

## Engineering judgment read routes

The focused `pragmatic-engineering` skill recognizes speculative architecture,
hidden product policy, prose/keyword intent engines, redundant semantic judges,
one-off framework drift and tests preserving the wrong behavior. It supplies
simpler alternatives and legitimate-complexity counterexamples, not an enforcement
workflow or permission to remove checks. Its frontmatter routes engineering
planning, implementation and relevant design review; short links from clean-code
and delivery-engineering retain those skills' structure/flow ownership. There is
no universal startup full-skill load or new runtime judgment mechanism. Inline
lessons cover YAGNI's implementation/delay/carrying/repair costs, simple design,
wrong-abstraction alternatives and end-to-end feedback; references are attribution,
not required external reads.

The existing [task creation helper](../src-tauri/harness-skills/.agents/skills/task/task-lifecycle.md#intent-first-engineering-formation)
owns proportionate intent/preserved-workflow assessment, inspected responsibility
placement and clarification of unresolved material choices before specification.
Shared guided Create blocks route both direct and compiled launch prompts there,
then to whole-packet reconciliation before finalization. Settled decisions are
reused; corrections and rejected proposals survive in existing plan/spec sections.
No new schema, semantic classifier, questionnaire ceremony or Start gate is added.

Scenario review assesses meaning separately from packaging tests. Native discovery
proves availability, not future agent compliance or installed-app adoption.

## Standing-document authoring

[task → Changing a documented rule](../src-tauri/harness-skills/.agents/skills/task/SKILL.md#changing-a-documented-rule)
owns how a task writes down a changed rule or contract in repository documentation,
epic `repos.json` catalogs and maintained guidance. It sits in the skill entry so that
implementation sessions meet it, not only task creation; the lifecycle helper's
packet-authoring section links to it. It is authoring guidance with no checker, gate
or required read of its own, and it does not ask for existing documents to be rewritten.

## Reads and optional plugins

Use the advertised native Pi `SKILL.md` location; resolve helpers relative to its
directory, not the process working directory. Resolve historical built-in
`.agents/skills/<name>/...` references the same way. On first use, genuinely read
required `task` and `task-state.md` guidance with the read tool; discovery does
not count. A prior skill/helper read satisfies an applicable prerequisite only
while its content remains usable and unchanged in current context. Ordinary
replies, handoffs, replay and actual Resume are not themselves reread triggers.
Compaction/restoration alone proves neither retention nor loss. Read required
missing, truncated, summary-only, changed or freshness-uncertain guidance before
the action that needs it, rather than blindly reloading every skill. Changed
bundled generation or applicable mutable guidance requires renewed reads; immutable
generation identity supports reuse without a per-turn hash/stat/read preflight or
persistent reuse ledger. First-use and conditional safety prerequisites remain.

This is guidance reuse, not task-state reuse: refresh applicable checklist/spec/trace,
current controls, gates, Stop/Pause and ownership; execute required sweeps even when
their instructions remain loaded. Tracking preserves actual bundled, legacy and
custom paths and read-size metadata; same-name paths are distinct reads. Reuse
never synthesizes another successful-read event.

The existing guard grants read-only file/search-tool access to the exact runtime
skill directory, not its parents/siblings or mutation/Bash access. Cockpit read-file
links can preview regular bundled Markdown through the existing bounded native
preview interface; those tabs are read-only. Workspace mutation and system-app
permissions are unchanged.

Optional custom skills and `.agents/skills/plugins.json` belong to the **selected
workspace**. The registry remains schema v1 and ordered; an absent/empty optional
tree is valid. On first loading a bundled base, explicitly read the workspace registry,
then enabled matching plugin `SKILL.md` files in registry order. Reuse requires
usable unchanged baseline and ordered plugin guidance with known selected-workspace
and registry provenance; read changed or uncertain registry/plugin guidance before
acting. Baseline retention cannot make unknown workspace/plugin state current.
For matching, `rh-epic`, `rh-gh-git`, `rh-resolve-conflicts` and `rh-task` targets
are equivalent to `epic`, `gh-git`, `resolve-conflicts` and `task` respectively.
Read each matching plugin once in registry order even if both targets are listed;
existing registry/plugin bytes are not migrated. Unknown targets still fail validation.
Resolve plugin paths against the workspace skill tree. Baseline conflict/override policy is
unchanged. Validation accepts extensions of every bundled base while rejecting
name collisions, malformed entries and paths escaping the selected workspace.

To install an independent custom skill, use the supported workspace
`.agents/skills/<custom-name>/SKILL.md` or `.pi/skills/` locations, Pi settings resource
paths, or `pi install <package> --local`. Review unfamiliar content and project
packages before granting trust. Use a distinct name: bundled names are reserved.
A plugin additionally needs its existing ordered registry entry and applicable
operator approval; independent skills need no registry entry.

## Friction capture and explicit intake (T1381)

Bundled `task/task-state.md` owns qualification and record-only task-local
friction capture, regardless of severity/recurrence. Sweeps neither publish work
nor interrupt implementation for improvement approval. Explicit wrench/friction-scan
intake evaluates evidence/ownership/duplicates and uses ordinary complete Not started
creation. `task-lifecycle.md` owns concise qualitative responsibility/read-frequency/
cost guidance; no mandatory tables/calculator/joint approval applies to new tasks.
The legacy `e0001-proposals.md` helper was retired after 0.4.0 (T1736): no live
Proposed records remained. Older cached generations containing it stay recognized for
retention. Historical Proposed records stay non-startable, and the Kanban review
prompt reads their saved requirements from the packet itself.

New assets require a rebuilt/updated app; running immutable generations, historical
packets, legacy workspace copies and custom resources are not rewritten. Selected
workspace active-policy alignment needs its separately authorized source-first PR.

## Resource regression fixture

After `npm run bundled-pi:prepare`, run:

```bash
npm run smoke:bundled-skills -- /absolute/task-scratch/fresh-resource-fixture
```

The pinned native loader fixture checks all ten skill paths/bytes against
global, workspace, configured and package collisions; preserves custom/plugin and
legacy bytes; and verifies zero executable extensions and resource-free probes. It
also proves no app-owned prompts, fresh/repeated hygiene-prompt absence, continued
independent same-name custom prompt discovery and unchanged/customized legacy
command documentation. It
uses a fresh isolated HOME and refuses to overwrite an existing fixture. An optional
second argument selects a real materialized package from the dev-app smoke. This
resource-only SDK fixture is not a production SDK host, provider authentication
proof, real GUI read smoke or packaged-app evidence.

## Compatibility, migration and rollback

Bundled-cache retention is the strict ten-generation policy above, not permanent
retention; it does **not** change the separate byte-preservation policy for workspace copies
below. Retained 12- and 64-character generation Markdown previews keep the existing
finite allowlist, read-only, regular-file and no-symlink restrictions; package/context
files and mutation remain forbidden. Old contexts/transcripts are not rewritten.
Rollback to an older binary may create long names again but cannot automatically
restore evicted generations or their old paths. Use a separately authorized compatible
build/install to activate source changes; this is not installed-app proof.

Fresh workspaces seed only the optional registry, not built-in copies. Workspace
recognition and current harness validation no longer require a local skills tree.
Scaffold drift still protects `AGENTS.md` and `.gitignore`; missing/changed legacy
skill or command copies are no longer required drift. Fresh scaffolds do not seed
`.agents/commands`; current harness validation accepts its absence. Unrelated
required checks, optional plugins and custom resources retain their prior rules.
Shared workspace guidance has separate ownership; this resource migration does
not rewrite selected-workspace AGENTS/skills or grant policy-alignment authority.

Existing built-in copies are **preserved byte-for-byte**. Launch never rewrites,
backs up, removes or relocates tracked workspace content. Native authoritative
selection makes this handling repeatable without a destructive startup migration.
Existing custom skills and registry bytes remain untouched. No name-only deletion
or recursive backup discovery is permitted.

Legacy `rh-hygiene` command bytes also remain untouched. Keep the command while an
installed older runtime or running session needs it. Before retiring it in a
separately reviewed workspace PR, prove compatible installed command discovery,
origin and start/resume behavior, review exact paths/bytes, preserve customized
content outside active discovery, and record the previous tracked restore revision.
Restore that revision's `.agents/commands/rh-hygiene.md` before using an older runtime
that requires the workspace command. Source/dev/packaged proof is not installed
adoption; this task grants no release/install/restart or cleanup authority.

Retirement is an explicit, reversible workspace PR, not a background app action:

1. Prove the new runtime's advertised/readable built-ins, plugins and resume behavior.
2. Review every retiring path and preserve any changed bytes in a reviewed location
   outside all active skill-discovery roots (including configured/package roots).
   Git history alone is not permission to discard unknown customizations.
3. Keep old paths while an installed old app or running session needs them. Do not
   bulk-rewrite historical task packets or mutable custom prompts.
4. Review the staged move/deletion and validation in the workspace PR. Record backup
   paths and restore them before rolling back to an old app requiring local copies.

The maintained workspace can align guidance to advertised locations while retaining
legacy copies: old Pivan advertises workspace locations; new Pivan advertises bundled
ones. This preserves old-runtime operation without recreating copies in fresh
workspaces. No operator install/restart is part of this source change. Normal
operator delivery requires a later approved released installer/reinstall. Source,
dev-app, packaged-asset and installed-app evidence must be reported separately.

## Task attachment retirement (T1717)

Source-owned task guidance/scaffold routes new retained task inputs and
outputs, including text, to selected-primary-workspace artifacts. Submitted guided
Create screenshots instead (T1738, changing only that part of T1717) use
each canonical ticket's resolver-returned evidence `input-images/`, expiring with
configured evidence/default task scratch, separate from generated smoke `screenshots/`.
Copies survive composer/session cleanup and handoff only until ordinary expiry;
preserve essential interpretation/verification in durable text. Genuine artifacts,
existing historical image copies and links remain unchanged, with no migration or cleanup.
The content-commit producer/close cleanliness prerequisite and task-content seed are
retired, not migrated. Legacy content remains readable; epic reference content and
operational sync eligibility are unchanged. The source-first, selected-workspace-second
T1717 scoped operator override permits only this retirement-specific shared alignment;
unrelated E0001 ownership, historical packets and byte-preserved legacy built-ins remain.
The owning [storage contract](workspace-artifacts.md) covers copy integrity, local-only
storage, optional backup and the paired migration recovery change. Old running/installed
participants may still use the old rules until separately authorized compatible adoption;
source delivery grants no release/install/restart or live historical migration.

## Scaffold ownership and drift

Resource inventory/discovery and legacy-copy handling stay in the sections above;
do not infer scaffold ownership from historical workspace paths. Fixed built-in GUI
prompts are compiled from `src-tauri/harness-prompts/`, with no workspace override or
runtime filesystem fallback. New workspaces receive no built-in prompt seeds.
Legacy/custom `.agents/prompts` files remain untouched and are informational extras,
not required scaffold drift; custom Pi discovery remains unchanged. The optional
skill registry remains a mutable seed; other owned drift protection remains.
Shared workspace guidance alignment remains a separately authorized change.

Confirmed **Create new workspace** also creates an empty, Git-ignored
`tmp/.metadata_never_index` using exclusive, no-follow scratch materialization.
This is a best-effort macOS Spotlight hint, not a guarantee of exclusion on modern
macOS or reduced CPU use; scratch scanning as the cause of CPU activity is unproven.
It is not an embedded owned asset or a workspace-root marker. Unsafe tmp paths,
marker collisions and I/O failures return a creation error and retain earlier
scaffold artifacts. Clone/open/select do not backfill or repair this marker;
existing workspaces require a separately authorized addition.

Prompt edits ship only after rebuilding/updating Pivan. No on-disk migration occurs. Rollback requires a reviewed source revert and rebuilt older runtime; prompt-free workspaces may need that older runtime's matching scaffold restored before using its editable-prompt behavior. Never automatically restore, overwrite or delete legacy files.

For scaffold/manifest/startup-drift changes, audit the explicitly selected workspace
from the source checkout before edits:

```bash
python3 scripts/check_workspace_scaffold_drift.py --workspace-root /absolute/selected/workspace --scaffold-root src-tauri/workspace-scaffold
python3 scripts/check_workspace_scaffold_drift.py --check-manifest
```

Review/validate the source baseline first, then align only the selected workspace
when authorized and needed in a separate worktree/PR. Rerun drift: required drift
must be zero or explicitly classified; extras/seed variance remain informational.
Shared workspace guidance has separate ownership. Source delivery does not install
packaged/scaffold behavior: normal operators need a separately authorized matching
installer/reinstall; contributor rebuild/relaunch uses install-prod/launch-prod only
when explicitly authorized. Docs/policy alignment alone needs no install. No
multi-workspace sync, legacy restoration/deletion or operator-app restart is implied.
