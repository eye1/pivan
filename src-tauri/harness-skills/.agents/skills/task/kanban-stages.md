# Kanban stages — dominant current work

Read when planning/creating/specifying a Kanban task, executing or resuming one,
or reviewing readiness/delivery. Resolve this helper relative to the advertised
`task/SKILL.md`, never a legacy workspace copy. Non-Kanban work gains no record,
scheduler or extra workflow.

## Choose purpose, not operational status

The LLM chooses the stage from current task truth and updates it through the
canonical writer. The five board columns are:

| Stage          | Dominant purpose                                                       | Persisted schema-v1 lane |
| -------------- | ---------------------------------------------------------------------- | ------------------------ |
| Intake         | Captured, not started                                                  | Intake                   |
| Implementation | Produce/change the agreed output                                       | Coding                   |
| Validation     | Assess readiness against agreed requirements                           | QA                       |
| Delivery       | Get validated output into its agreed destination                       | Review/PR                |
| Done           | Agreed delivery complete and lifecycle closed under existing authority | Done                     |

Legacy `Integrate` also displays in Delivery. `Cancelled` remains distinguishable
terminal cancellation, not successful delivery. These are display meanings, not
new accepted JSON lane strings. Keep existing `targetReturnLane` and historical
transition tokens intact; do not migrate historical tasks.

- Iterative tests, early actual smoke and localized repairs can stay Implementation.
  Final readiness assessment belongs in Validation. Substantial validation repair
  can return to Implementation; stages may be skipped or revisited.
- Normal validated source publication, review/feedback, required exact-head hosted
  CI, merge and confirmation belong in Delivery. An early-feedback PR alone does
  not force a move. Merge alone does not finish other agreed work.
- Documents/reports/artifacts use their agreed destination without invented PR or
  deployment requirements. An explicit release outcome still requires that release.
- Running, blocked, paused, needs-operator, failure, approval and worker settlement
  describe operation, not columns. A selected manual QA gate does not itself choose
  Validation. Failed evidence stays failed in every stage; moving a card waives no gate.

## Persist deliberately

Read the current checklist, spec, latest trace and saved controls (ownership, Stop/Pause) first. Keep the current stage, state and next action in `kanban.json` ([fields](kanban-json-schema.md)) using `pivan-harness kanban-transition`; trace may record history. Do not duplicate operational state in checklist Notes.

- **Stage moves:** `--phase implementation` (`Coding`), `--phase validation` (`QA`), `--phase delivery` (`Review/PR`), each with `--next-action` and `--evidence`. The old `coding`, `qa` and `review-pr` names still work. Never write `Validation` or `Delivery` as JSON lane values.
- **Operational states** `blocked`, `needs-operator`, `ci-failed`, `validation-failed`, `runner-merge-pending` and pre-close `done` keep the current stage. `--phase done` is not lifecycle finalization.
- **`--bookkeeping`** only updates next action and evidence; it cannot move a stage or add PR data.
- **Custom** `--lane <wire-token> --substate <state> --run-state <state>` is available for an authorized explicit transition.

A fresh Start moves the card into Implementation; [reopening a Done task](task-lifecycle.md#reopen-a-done-task) also returns it there, without launching a worker. Resume, heartbeats and outcomes keep the saved stage. No stage grants Start, another worker, merge, deployment, release, completion, successor or cleanup authority, and review/readiness is not delivery: apply [delivery before agent completion](SKILL.md#delivery-before-agent-completion).
