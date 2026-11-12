---
name: rh-resolve-conflicts
description: >
  Safe Pivan generated-summary conflict resolution guide. TRIGGER when: a
  checkout is in a git merge/rebase conflict state, generated summary files
  (`README.md`, `epics/*/INDEX.md`, or generated status fields in
  `epics/*/epic.md`) have conflict markers, or the operator asks to resolve
  Pivan summary conflicts. Stop for source-of-truth, skill/protocol, code,
  docs, binary, or ambiguous conflicts.
---

# rh-resolve-conflicts — generated summary conflict resolver

Resolve merge/rebase conflicts that are limited to Pivan-generated summary files by regenerating them from task checklists, never by hand-merging generated Markdown.

**When you need this:** Pivan's GUI auto-sync handles generated-only conflicts automatically, but only in the **primary workspace checkout on `main`** (on Pi session start and after each turn); it aborts when human-written files are also conflicted. It never runs in task worktrees. Use this skill in a `pivan-workspace` feature worktree (for example when syncing a harness PR branch with `origin/main`), in a terminal session outside the GUI, or after auto-sync refused. Source-repo worktrees contain no generated summaries, so any conflict there is real content: resolve it as normal engineering work. If there are no conflict markers and summaries are merely stale, run `pivan-harness validate-harness --repair-generated-progress` instead.

## Boundaries

- Do not push, merge protected branches, force-push shared branches, deploy, or mark any task Done.
- Do not run `git add -A` or `git commit -a`, and do not stage unrelated files.
- Resolve only the safe/generated classes below. Stop and report when source of truth is conflicted, missing, ambiguous or outside those classes.

## Conflict classes

**Safe/generated**, auto-resolvable only when every conflicted hunk is generated state:

- `README.md` — epic summary rows written by `pivan-harness sync-progress`.
- `epics/*/INDEX.md` — task table rows written by `sync-progress`.
- `epics/*/epic.md` — only the top-level `**Status:**` line. If a hunk touches human-written epic prose, stop.

**Unsafe/source of truth**, never auto-resolved:

- Task files: `epics/*/T*/checklist.md`, `plan.md`, `trace.md`, `tech-spec.md`, `kanban.json`, `friction.md`.
- Source code, scripts, docs, skills, `AGENTS.md` and other protocol files, unless the active task owns that exact path and the caller asked for manual work.
- Binary files, or any file where generated and human-written hunks are interleaved.

**Mixed sets:** you may resolve the safe files if their source checklists are clean, leave unsafe ones unresolved and unstaged, and report them. If regenerating would require choosing between conflicting checklist, plan or trace content, stop without resolving anything.

## Workflow

1. **Inspect.** Run `git status --short` and `git diff --name-only --diff-filter=U`, then check markers with `rg -n '^(<<<<<<<|=======|>>>>>>>)' -- <path> ...`. Classify every unresolved path as safe, unsafe or ambiguous; ambiguous counts as unsafe.
2. **Pick the sync set.** For an `INDEX.md`, include every task in that epic (or at least those in the conflicted rows). For `README.md`, the epics in the conflicted rows (every epic if unclear). For an `epic.md`, at least one task in that epic. Run `pivan-harness checklist verify` on each source checklist; if any is conflicted or invalid, stop.
3. **Clear markers on safe files only:** `git checkout --ours -- <safe-path> ...` (use `--theirs` only if asked). This side is temporary input; regenerate immediately.
4. **Regenerate:** `pivan-harness sync-progress <epic> <task-id>` for each pair, then confirm no markers remain in those files.
5. **Validate:** when the surrounding work touched harness or protocol files, also run `pivan-harness validate-harness-core`. Separate failures caused by the regenerated files from pre-existing ones and report both exactly.
6. **Stage only the regenerated safe files** (`git add README.md epics/<epic>/INDEX.md ...`) and confirm with `git diff --cached --name-only`. Leave unsafe paths unmerged.
7. **Record and report.** If the active task's `trace.md` is not conflicted, append a short entry with `pivan-harness trace append`. Always report: conflicts found, classification per path, files regenerated, commands run, validation results, staged files, unresolved paths with reasons, and the next action.
