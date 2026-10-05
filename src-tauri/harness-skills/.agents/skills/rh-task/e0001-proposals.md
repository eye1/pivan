# rh-task helper — E0001 proposal stubs

Use this helper only when the task-state sweep surfaces a harness-scope finding that should become an E0001 proposal.

This helper covers the **auto friction-scan proposal** path only (`🔵 Proposed` stubs gated on layer+cost). Operator-initiated E0001 task creation is a different path: use the normal task-creation workflow in `task-lifecycle.md` and finalize as `🟡 Not started` once `plan.md` includes a Target layer table and a preliminary Cost estimate. Do not route operator-initiated E0001 tasks through this `🔵 Proposed` helper.

## Promotion filter

Promote only when the fix targets a T1/T2 harness layer. Task/epic-scoped findings resolve inline, not as E0001 tasks.

## Approved learning target

Auto friction-scan proposals that extend existing scaffold skill guidance must target an additive workspace plugin skill plus a `.agents/skills/plugins.json` registry entry. The proposal should name the base scaffold skill in `extends`, inherit the target layer/tier/frequency evidence from that base skill, and keep the scaffold skill authoritative on conflicts. After approval, implementation may create or update only the proposed plugin skill and registry entry. Promoting a proven local plugin into generic scaffold guidance is a separately scoped Pivan-developer task, not part of the auto-learning proposal.

## Reserve the task ID

Before writing files, reserve the ID atomically:

```bash
pivan-harness reserve-task-id epics/E0001-harness-improvements <slug> --json
```

Use the returned `task_id` and `task_dir`; do not scan/increment task IDs manually. Stop on allocator errors, including duplicate IDs or invalid slugs. Resolve the creator with workspace `git config user.name` and stop if it is unavailable; proposal checklists in `creating` state must include non-empty `**Created by:**` before verification.

## Stub layout

Split proposal narrative and checklist state so the checklist remains thin and GUI-friendly.

### `plan.md` — full proposal narrative

Required shape:

- `← [checklist](checklist.md)` nav line, blank line, then `# Plan — <title> (v1)`
- Source / Problem — where the finding came from and what is broken
- Proposed change — the fix
- **Target layer** table
- **Cost estimate** table + decision line
- Acceptance criteria

### `checklist.md` — thin canonical-schema stub

Required shape:

- H1-first checklist nav: `# Task TNNNN — <title>`, then `← [E000N-<epic>](../../INDEX.md)` and `→ [plan](plan.md) · [trace](trace.md)`
- `## Status: 🔵 Proposed`
- `**Epic:** harness-improvements`
- `**Created by:** <git config user.name>`
- No stored Progress metadata; percentage derives from status and eligible phase leaves.
- `**Task creation state:** creating`
- `## Notes` → `Awaiting operator approval (layer + cost) — see [plan](plan.md)`; keep Notes last.
- `## Goal` → 1–3 line summary
- No `## Phases` yet; add phases only when execution starts

Also create an empty `trace.md` with standard nav and heading.

## Mandatory Target layer table

```markdown
| File   | Tier     | Why not a higher tier                                                  |
| ------ | -------- | ---------------------------------------------------------------------- |
| <file> | T1/T2/T3 | <reason — e.g. "fleet-specific, not applicable outside fleet context"> |
```

For T1, justify universality instead: `applies to all epics, not scoped to a single context`.

## Mandatory Cost estimate table

```markdown
| Change        | File   | Tier     | Token delta |
| ------------- | ------ | -------- | ----------- |
| <description> | <file> | T1/T2/T3 | ±N tokens   |

Session cost delta: computed by `pivan-harness calc-proposal-cost <input.json> --format markdown`
Clarity impact: ±N turns/session × T1/T2/T3
Operator time delta: <positive / neutral / negative> — <reason>
Decision: <ship / don't ship / needs redesign>
```

Tier reference after the operational command-to-skill migration:

| Tier | Typical files                                                                                               | Turns in scope |
| ---- | ----------------------------------------------------------------------------------------------------------- | -------------- |
| T1   | `AGENTS.md`                                                                                                 | 100            |
| T2   | session-hot operational skill files such as `rh-task/SKILL.md`, `rh-task/task-state.md`, `rh-epic/SKILL.md` | ~80            |
| T3   | on-demand helper refs under `.agents/skills/`                                                               | ~20            |

## Cost-script rule

For new E0001 proposal cost, do not do arithmetic manually. Create a small JSON input and run `pivan-harness calc-proposal-cost <input.json>` or `--stdin`. If structured `from`/`to` token inputs are missing, state that cost is unavailable pending script input rather than guessing.

## Stub creation

`pivan-harness pi-session-friction-scan` is scan/report only and must not create proposal stubs, reserve task IDs, compute proposal costs, or mutate task state. When a scan surfaces a harness-scope finding, create the E0001 proposal through the normal Pivan task workflow and this helper's stub shape/cost-script rules; the operator still reviews layer + cost before implementation.
