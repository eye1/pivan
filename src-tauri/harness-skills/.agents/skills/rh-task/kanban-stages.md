# Kanban stages — dominant current work

Read when planning/creating/specifying a Kanban task, executing or resuming one,
or reviewing readiness/delivery. Resolve this helper relative to the advertised
`rh-task/SKILL.md`, never a legacy workspace copy. Non-Kanban work gains no record,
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

Read current checklist/spec/latest trace and saved controls/ownership/Stop/Pause.
Declare `Lane/state: <stage> / <state>. Next action: <action>` in checklist Notes
and trace whenever updating checklist/Kanban. Use `pivan-harness kanban-transition`
for an existing record; do not invent a second workflow or per-command ceremony.

With matching source/runtime, intentional stage presets are `--phase implementation`
(`Coding`), `--phase validation` (`QA`) and `--phase delivery` (`Review/PR`). Legacy
`coding`, `qa`, `review-pr` aliases remain supported. Supply `--next-action` and
`--evidence`. Consult installed `--help`: older runtimes lack the new aliases.
Custom `--lane <wire-token> --substate <state> --run-state <supported-state>` remains
available for an authorized explicit transition. Never write literal Validation or
Delivery as JSON lanes or patch an installed helper to obtain support.

Operational presets `blocked`, `needs-operator`, `ci-failed`, `validation-failed`,
`runner-merge-pending` and pre-close `done` preserve the chosen stage with matching
runtime. Older presets may force Review/PR: use supported explicit custom flags
when preservation is needed. `--bookkeeping` only reaffirms existing lane/substate
and preserves execution controls; it cannot move a stage or enrich PR metadata.
`--phase done` is not lifecycle finalization. Only actual fresh Start has existing
Implementation-entry authority; Resume/heartbeats/outcomes preserve saved stage.

Lane selection never grants Start/Resume, another worker, merge, deployment,
release, completion, successor or cleanup authority. Independent controls and
provider checks still bind. Review/readiness is not delivery confirmation: apply
[delivery before agent completion](SKILL.md#delivery-before-agent-completion),
including every agreed PR and legitimate no-PR outcomes. Source changes are not
installed adoption; retain adverse facts and report incompatible participants.
