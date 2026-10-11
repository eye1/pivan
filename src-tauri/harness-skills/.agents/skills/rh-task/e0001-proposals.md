# rh-task helper — E0001 proposal stubs

Use this helper only when the task-state sweep surfaces a harness-scope finding that should become an E0001 proposal.

This helper covers the **auto friction-scan proposal** path only (`🔵 Proposed` stubs gated on layer+cost). Operator-initiated E0001 task creation is a different path: use the normal task-creation workflow in `task-lifecycle.md` and finalize as `🟡 Not started` once `plan.md` includes a Target layer table and a preliminary Cost estimate. Do not route operator-initiated E0001 tasks through this `🔵 Proposed` helper.

## Promotion filter

Promote only when the fix targets a T1/T2 harness layer. Task/epic-scoped findings resolve inline, not as E0001 tasks.

## Approved learning target

Auto friction-scan proposals that extend existing scaffold skill guidance must target an additive workspace plugin skill plus a `.agents/skills/plugins.json` registry entry. The proposal should name the base scaffold skill in `extends`, inherit the target layer/tier/frequency evidence from that base skill, and keep the scaffold skill authoritative on conflicts. After approval, implementation may create or update only the proposed plugin skill and registry entry. Promoting a proven local plugin into generic scaffold guidance is a separately scoped Pivan-developer task, not part of the auto-learning proposal.

## Publish the Proposed stub

Before expanding files, use the canonical publisher:

```bash
pivan-harness create-task-stub epics/E0001-harness-improvements <slug> --title "<title>" --status proposed --json
```

Use the returned `task_id` and `task_dir`; do not scan/increment IDs or use a separate allocator/manual writer. The shared publisher owns reservation, creator/timestamp/navigation, verification, summary sync, commit/push, guarded recovery and publication receipts. Stop on errors and preserve retained evidence. If the installed helper lacks `--status`, report the coordinated app/harness upgrade limitation; do not patch installed bytes or fall back to manual publication. Publication does not approve the proposal, lock it, or start implementation.

## Stub layout

Split proposal narrative and checklist state so the checklist remains thin and GUI-friendly.

### `plan.md` — full proposal narrative

Required shape:

- Preserve generated `← [checklist](checklist.md)` navigation and `# Plan — <title>` heading
- Source / Problem — where the finding came from and what is broken
- Proposed change — the fix
- **Target layer** table
- **Cost estimate** table + decision line
- Acceptance criteria

### `checklist.md` — thin canonical-schema stub

Preserve the publisher's H1-first navigation and metadata, including `Created by`, canonical UTC `Created at`, validated Epic and `Task creation state: creating`; do not hand-author replacements. Resolve the packaged canonical reference with `pivan-harness docs path checklist-schema.md` and read the returned path; it owns the schema.

- Keep `## Status: 🔵 Proposed` and creation state `creating` while awaiting approval.
- Replace `## Goal` with a 1–3 line summary.
- Keep `## Notes` last: `Awaiting operator approval (layer + cost) — see [plan](plan.md)`.
- No stored Progress metadata or implementation `## Phases`; add phases only through the existing approval/activation path.
- Preserve generated `trace.md` navigation/heading and append relevant deltas.

Verify the expanded checklist, run plan/checklist lint and navigation checks as applicable, then sync progress with `pivan-harness sync-progress E0001-harness-improvements <task-id>`. Present layer + script-backed cost together and stop for joint operator approval; normal stub finalization does not approve a Proposed task.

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
