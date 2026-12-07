# Bundled skills: legacy and history

← [Bundled harness skills](bundled-harness-skills.md)

Read this only when working on generation retention, a retired built-in, or the
retirement of legacy workspace copies. The rules in force are in
[Bundled harness skills](bundled-harness-skills.md); nothing here changes them.

## Recognized historical inventories

Retention recognizes a finite set of older generation inventories so that it can
count and evict them. Each keeps its original bytes, paths and digest order; retained
digest verification binds those original bytes. The current inventory never
materializes a retired asset, and a partial historical set fails closed.

- **Later additions.** Historical inventories may omit the later `smoke-testing`,
  `pragmatic-engineering` and `ci-design` skills, in the order they were added. They
  may also omit the later repository-catalog schema helper. Generations that already
  use canonical skill names recognize four complete inventories: before
  `documentation`, with `documentation` but before `task/task-execution.md`, with
  both but before `ui-design`, and with all three. Each later asset without the one
  added before it (the execution helper without `documentation`, or `ui-design`
  without the execution helper) is not a historical inventory. Other missing
  canonical assets still refuse;
  current validation requires the complete compiled inventory exactly.
- **Skill count.** Historical eight-, nine- and ten-skill fixture labels include the
  retired fleet skill and are not today's skill count.
- **Hygiene prompt.** Older inventories contain `prompts/rh-hygiene.md` in its original
  digest position after `package.json`, with the matching historical manifest.
- **Fleet skill.** The organisation-specific `rh-gh-git-fleet` skill and its four
  helpers were retired after 0.4.0 (T1736). Older generations always contain all five
  assets right after `rh-gh-git/SKILL.md`. Generic release and branch-protection
  techniques moved into `gh-git`.
- **Proposals helper.** The `e0001-proposals.md` helper was retired after 0.4.0 (T1736)
  because no live Proposed records remained. Historical Proposed records stay
  non-startable, and the Kanban review prompt reads their saved requirements from the
  packet itself.
- **Renamed skills.** `epic`, `gh-git`, `resolve-conflicts` and `task` were named
  `rh-epic`, `rh-gh-git`, `rh-resolve-conflicts` and `rh-task` before 0.5.0 (T1845).
  Pre-rename inventories keep their original paths and digest order.

## Retiring legacy workspace copies

Legacy copies are built-in skill copies under `.agents/skills/` and the old
`.agents/commands/rh-hygiene.md` command. Retiring them is an explicit, reversible
workspace PR, not a background app action:

1. Prove the new runtime's advertised/readable built-ins, plugins and resume behavior.
2. Review every retiring path and preserve any changed bytes in a reviewed location
   outside all active skill-discovery roots (including configured/package roots).
   Git history alone is not permission to discard unknown customizations.
3. Keep old paths while an installed old app or running session needs them. Do not
   bulk-rewrite historical task packets or mutable custom prompts.
4. Review the staged move/deletion and validation in the workspace PR. Record backup
   paths and restore them before rolling back to an old app requiring local copies.

Keeping the legacy copies preserves old-runtime operation without recreating copies
in fresh workspaces.
