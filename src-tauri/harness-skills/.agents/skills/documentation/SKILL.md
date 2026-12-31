---
name: documentation
description: >
  Where written knowledge goes in a Pivan-managed workspace and repository, how
  large each document should be and what to leave out. TRIGGER before writing or
  changing repository docs, skills, prompts, AGENTS.md, epic guidance or a task
  packet (plan, tech spec), and when reviewing a branch that changes them.
  Routine checklist ticks and trace entries during execution need no read.
---

# documentation — one owner, current rules, right size

Documents are read far more often than they are written, mostly by sessions that pay for every byte and arrive without your context. State what holds now, in the one place that owns it, and leave the rest out. This guide governs how things are written down, not whether a change is allowed: it adds no approval step and no checker of its own.

## Core rules

1. **One owner per fact.** Each rule, contract or procedure is stated in one document; everything else links to it with a short pointer. Before writing, find the owner. If a fact has none, choose one from the tables below, not the file you happen to have open.
2. **State the rule in force.** When a rule changes, rewrite the passage that states it so that it reads as the current rule. Do not append a paragraph describing what a task changed ("T0123 extends the above"): the reader then has to rebuild the rule from the old text plus every later delta. Keep each constraint, reason, example and exception that still holds, remove only what the change makes false, and fold in earlier amendments to the same rule. If they conflict, settle it from the history or ask.
3. **Tasks own documentation change history.** Record decisions, task-specific observations, measurements and retired inventories in the task's `trace.md` or appropriate task evidence; PRs and Git retain exact former wording and provenance. Do not create or append repository history/evidence archives of superseded paragraphs or task deltas merely because a guide was edited, even when only a task ID was removed; moving those copies to another archive is no improvement. Link the real task/PR authority when needed instead of retelling the change. Task IDs belong in that history, not in rule text; release notes state only the concise operator outcome. Preserve complete live guidance, including needed current migration procedures.
4. **State a boundary once.** A disclaimer such as "a source merge is not an installation" belongs in the passage that owns that boundary, not in every section that might be misread.
5. **Link the authority for an exception** (a task, PR or policy section) instead of retelling how it was decided.
6. **Leave out what the reader can see or does not need:** obvious code, file inventories that drift, a log of what you read, and standing policy copied from its owner.

## Which document owns what

| Document            | Owns                                                                 | Leave out                                              | Budget                             |
| ------------------- | -------------------------------------------------------------------- | ------------------------------------------------------ | ---------------------------------- |
| `AGENTS.md`         | Rules every session needs, each stated once                          | Procedures, examples, epic-specific rules              | 12 KB                              |
| `epic.md`           | Goal, reason, scope and constraints of one epic                      | Task status, procedures                                | 6 KB                               |
| Epic `content/`     | Epic-specific rules                                                  | Copies of skills or repository docs                    | 12 KB per file                     |
| Epic `briefs/`      | The operator's current page for a feature or run                     | Working notes, copies of task packets                  | No budget                          |
| `repos.json`        | Repository facts, entry links and CI setup                           | Prose and commands                                     | Schema only                        |
| Epic `decisions.md` | Decisions outside a task and operator corrections                    | Task decisions, work notes                             | Searched, not read whole           |
| Skill `SKILL.md`    | The frequent procedure for one job                                   | Rare detail, history                                   | 12 KB                              |
| Skill helper        | Rare detail, read on demand by section                               | The skill entry restated                               | 16 KB                              |
| Prompt              | Role, boundaries and pointers for one session type                   | Rules a skill already owns                             | 4 KB; 8 KB with procedure          |
| Repository README   | What the project is, how to start, where to read next                | Contracts and internals                                | 15 KB                              |
| Entry router        | Which guide to read for which change                                 | The contracts themselves                               | 16 KB, read whole                  |
| Contract guide      | Current behavior, invariants and interfaces of one area              | Task history, evidence logs                            | 6 KiB per section; 48 KiB per file |
| Runbook             | Exact steps for one operation                                        | Policy and rationale                                   | 30 KB                              |
| Task trace/evidence | Change decisions, observations, retired inventories and measurements | Live guidance, copies of superseded prose (use PR/Git) | No guidance budget; read as needed |
| Release note        | The outcome for the operator                                         | The implementation story                               | One bullet, two sub-items          |

Follow a repository's own map of its documents when it has one, usually in its entry router. Epic `notes.md` and `artifacts/` are not guidance and have no budget. Index rows, `INDEX.md` and progress fields are generated, never written by hand.

**Budgets are review prompts unless the repository enforces them.** A size check that a repository has added (a failing check with per-document limits) binds like any other check; otherwise a budget gates nothing. A task whose agreed scope is reducing documentation may rewrite documents to meet a budget. Budgets assume the reader loads the file, or the section its router names, in one read. When a document is over budget, move live detail to its appropriate owner, link existing authority, and remove obsolete or repeated content without copying it into an archive. Split current guidance by reader (routine against rare); route change history according to the core rule above. Compressing prose into shorthand is not a size fix: it makes the text harder to read and removes nothing. Outside such a task, do not rewrite a document you are not otherwise changing just to meet a budget.

## Task packet

A packet tells the next session what to deliver and where the work stands. Size it to the change, not to the process.

| File           | Holds                                                                | Leave out                                        | Budget                     |
| -------------- | -------------------------------------------------------------------- | ------------------------------------------------ | -------------------------- |
| `plan.md`      | Problem, outcome, scope and non-goals, acceptance, decisions and why | Steps, code detail, copied policy, a reading log | 2 KB small; 6 KB otherwise |
| `tech-spec.md` | The technical contract a coder cannot get from the plan and the code | Sections with nothing task-specific              | 8 KB                       |
| `checklist.md` | Outcome-level steps and current state                                | Rationale, history                               | 4 KB                       |
| `trace.md`     | What happened, execution decisions, the evidence and the next action | Narration, pasted logs                           | About six bullets an entry |

**A small change gets a plan and a checklist only.** That covers docs-only work, guidance or prompt wording, research, a mechanical change, delivery of a prepared change, and any change that is localized, reversible and clear in intent. Record `Technical specification: not applicable — <reason>` in the checklist.

**Write a spec when the coder needs a contract:** new or changed interfaces, data shapes or schemas; behavior spread over several modules or owners; migration, compatibility or rollout; security, permissions, data integrity or concurrency; or edge cases that are not obvious from the code. Use the sections below, and only those with task-specific content:

- Execution outcome and guardrails
- Current behavior and evidence
- Target files and symbols
- Required behavior
- Interfaces and data shapes
- Edge cases and rejected cases
- Tests and validation
- Compatibility, rollout, and observability
- Open technical decisions
- Coder deviation authority

Do not invent unproven code detail. A material ambiguity is a question for the operator, not a paragraph.

**Cite standing policy; do not copy it.** The validation sequence, publication, CI and merge, repair limits, resources, Start and completion stay with their owners: [delivery-engineering](../delivery-engineering/SKILL.md#early-smoke-and-stable-head-validation), the task skill's [unified run contract](../task/SKILL.md#unified-run-contract) and [diagnosis and repair](../task/SKILL.md#diagnosis-and-bounded-necessary-repair), and the epic `repos.json`. A packet names its own tests, commands and smoke scenarios, and states a genuinely stronger obligation once, with its source.

The checklist Goal is the task's brief, shown in the Cockpit header and in Details: the user-visible outcome in at most two sentences and about 50 words, in operator language. Delivery and PR mechanics, CI, validators, schemas, file lists, compatibility notes and process belong in the plan. Good: "Operators see each task's brief in the Cockpit header and can expand it." Bad: "Add a header field, validate it in the schema and ship it in one PR with CI green." The Goal holds no links or evidence pointers (screenshots, files, specs); put them in the checklist Notes. Keep the normal navigation links. [Checklist phase authoring](../task/task-create.md#checklist-phase-authoring) owns phases, and the [task-state sweep](../task/task-state.md) owns how trace and friction are recorded. Never delete a real constraint, example or exception to reach a budget, and do not rewrite existing packets to match this section.

## Choosing the layer

Put a new rule in the cheapest layer that reaches its readers: a rule every session needs in `AGENTS.md`, a frequent procedure in the skill that owns the job, rare detail in a helper or a repository guide. Anything that can be checked mechanically belongs in code and tests, not prose. Consumers get a pointer, not a copy.

## Before you publish

- Each changed passage reads as the current rule, with no delta paragraph and no task ID in rule text.
- No fact is now stated in two places, and every pointer resolves to a real file and heading.
- Account for removed content in the PR or trace: it has another live owner, is change history retained by the task/PR/Git, is redundant or is wrong. Do not copy removed prose into an archive as proof; verify that live constraints, rationale, examples, exceptions and compatibility guidance remain complete.
- When shortening a prompt or skill, read every removed line in the diff and say where each rule now lives or why it is gone.
- Review changed documents against their budgets without treating size as permission to drop live meaning or create duplicate archives.
