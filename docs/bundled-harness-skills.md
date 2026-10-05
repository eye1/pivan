# Bundled harness skills

Pivan owns eight built-ins: `bash-cli`, `clean-code`, `delivery-engineering`,
`rh-epic`, `rh-gh-git`, `rh-gh-git-fleet`, `rh-resolve-conflicts`, and `rh-task`.
Their seven relative helpers ship with them. Source assets live in
`src-tauri/harness-skills/`; Rust embeds the complete inventory into both development
and packaged binaries. They are not workspace scaffold copies.

## Native discovery and authority

All Pivan working-session starts and resumes materialize one complete skill-only
Pi package under the app's `harness-skills/<content-digest>/` directory. Actual
readable files remain under `.agents/skills/<name>/` inside that generation.
The digest includes asset paths, bytes, format and runtime guidance. Publication
uses a private staging directory and atomic rename; concurrent launches reuse a
validated generation. Old generations are deliberately retained for running and
resumed sessions. Missing, changed, extra or symlinked assets fail launch with
preservation/recovery guidance, never silent fallback to stale workspace copies.
If a published generation is damaged, retain its bytes and identify sessions using
it before repair. Restore the reviewed matching assets, or prepare a new repaired
generation; moving a damaged generation into a reviewed backup outside discovery
requires confirming no running session still needs its old path. An unchanged
reinstall alone cannot repair a deliberately corrupted retained generation.

Pi 0.87.1's plain `--skill` additions load after discovered resources and cannot
establish bundled-name authority. Pivan instead uses Pi's native local package
resource interface, `--extension <skill-only-package>`. CLI package skills precede
discovered/configured skills. The package explicitly declares **zero executable
extensions**, prompts or themes. `--no-extensions` and the separately explicit
Pivan tool-boundary guard remain in force; unrelated extension discovery stays
disabled. Model/readiness catalog probes do not load this working-session package.

Duplicate built-in names emit native collision diagnostics: the bundled path wins,
including against legacy workspace, global and configured/package copies. Optional
non-colliding skills remain available through normal Pi discovery and project
trust. Pivan adds no skill installer UI, upstream patch or resource-loader host.
The supported default is the pinned bundled Pi version; a contributor system-Pi
override must independently demonstrate equivalent package precedence.

## Reads and optional plugins

Use the advertised native Pi `SKILL.md` location; resolve helpers relative to its
directory, not the process working directory. Resolve historical built-in
`.agents/skills/<name>/...` references the same way. Mandatory `rh-task` and
`task-state.md` read-tool loads still occur at session start/resume. Discovery does
not count as a successful read. Tracking preserves actual bundled, legacy and
custom paths and read-size metadata; same-name paths are distinct reads.

The existing guard grants read-only file/search-tool access to the exact runtime
skill directory, not its parents/siblings or mutation/Bash access. Cockpit read-file
links can preview regular bundled Markdown through the existing bounded native
preview interface; those tabs are read-only. Workspace mutation and system-app
permissions are unchanged.

Optional custom skills and `.agents/skills/plugins.json` belong to the **selected
workspace**. The registry remains schema v1 and ordered; an absent/empty optional
tree is valid. When reading a bundled base, explicitly read the workspace registry,
then enabled matching plugin `SKILL.md` files in registry order. Resolve plugin
paths against the workspace skill tree. Baseline conflict/override policy is
unchanged. Validation accepts extensions of every bundled base while rejecting
name collisions, malformed entries and paths escaping the selected workspace.

To install an independent custom skill, use the supported workspace
`.agents/skills/<custom-name>/SKILL.md` or `.pi/skills/` locations, Pi settings resource
paths, or `pi install <package> --local`. Review unfamiliar content and project
packages before granting trust. Use a distinct name: bundled names are reserved.
A plugin additionally needs its existing ordered registry entry and applicable
operator approval; independent skills need no registry entry.

## Resource regression fixture

After `npm run bundled-pi:prepare`, run:

```bash
node scripts/smoke-bundled-harness-skills.mjs /absolute/task-scratch/fresh-resource-fixture
```

The pinned native loader fixture checks all eight actual asset paths/bytes against
global, workspace, configured and package collisions; preserves custom/plugin and
legacy bytes; and verifies zero executable extensions and skill-free probes. It
uses a fresh isolated HOME and refuses to overwrite an existing fixture. An optional
second argument selects a real materialized package from the dev-app smoke. This
resource-only SDK fixture is not a production SDK host, provider authentication
proof, real GUI read smoke or packaged-app evidence.

## Compatibility, migration and rollback

Fresh workspaces seed only the optional registry, not built-in copies. Workspace
recognition and current harness validation no longer require a local skills tree.
Scaffold drift still protects `AGENTS.md`, `.gitignore` and `rh-hygiene`; skill-only
missing/changed copies are no longer required drift.

Existing built-in copies are **preserved byte-for-byte**. Launch never rewrites,
backs up, removes or relocates tracked workspace content. Native authoritative
selection makes this handling repeatable without a destructive startup migration.
Existing custom skills and registry bytes remain untouched. No name-only deletion
or recursive backup discovery is permitted.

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
