# Evidence — Kanban frontend ownership and workflows

← [Kanban frontend ownership and workflows](../kanban-workflows.md)

How changes to this area were tested, rolled out or migrated. Review and maintenance
background only, not a required read; the guide owns current behavior.

## Behavioral evidence

| Evidence                                                  | Real boundary                                                                                                                                         | Replacements / limits                                                                                                                                                                                                                                                           |
| --------------------------------------------------------- | ----------------------------------------------------------------------------------------------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `kanbanConnectedWorkflow.test.ts`                         | Start → saved metadata/activity/task assignment → explicit Resume; actual eligibility, serializers, session preferences, cockpit activation and Redux | Native/RPC/filesystem/template services only; simulated files, not disk proof. Original pre-extraction failing HITL assertion retained and now passes; all eight combinations cover stale UI projections. Refusal and uncertain startup preserve facts/identity/claim behavior. |
| `kanbanRunWorkflows.test.ts`                              | Store-free workflows, real eligibility/codecs/session preference collaborators                                                                        | IO, clocks and fact sinks. Pre/post-launch await failures, templates, partial writes, successor revocation, automatic gate ownership, release and Resume failures; no native/durable claim.                                                                                     |
| Existing thunk/board/dialog/navigation/shared-start tests | Existing policy, UI confirmation/cancel and state anchors                                                                                             | Existing declared service doubles unchanged; old thunk suite still replaces cockpit activation, so the stronger connected suite is complementary.                                                                                                                               |
| `kanbanAdmissionAdapters.test.ts` and existing RPC tests  | Actual typed transport wrappers and outcome/error mapping                                                                                             | Invoke transport replaced; verifies compatibility with capability doubles, not authority behind native commands.                                                                                                                                                                |
| `frontendFeatureBoundaries.test.ts` / architecture suites | Real ESLint config, all file ownership, exact public graph and rejected/valid controls                                                                | Static resolved imports, not whole-program effect proof. Migrated model React, event UI-intent, application outward imports and UI raw invoke probes are enforced.                                                                                                              |
| Isolated dev smoke                                        | Native admission/scan/file writes, Redux/UI and persisted task/session state                                                                          | Only raw Pi transport/provider execution substituted; never operator tasks, credentials or chains. Actual run evidence is recorded in task state/PR.                                                                                                                            |

Resume preserves saved human gates (operator-approved); the connected test protects it.
Native/durable evidence remains a separate gate.

## Semantic session compatibility (T1017) — Follow-up change-impact probes

- **Response envelope field:** the Kanban edit surface is `adapters/sessionOperations.ts`
  plus `kanbanSessionOperations.test.ts` compatibility fixtures; the application
  contract/workflow/direct fixtures need no envelope knowledge. A global protocol change
  also needs the platform service and its other consumers.
- **Start/Resume policy:** read `application/runWorkflows.ts`, its semantic capability
  signatures and `kanbanRunWorkflows.test.ts`. The new fallback/order/naming-confirmation
  fixtures require only model/name values and acknowledged/rejected operations, not
  serialization or accepted response names. Eligibility remains in domain; metadata
  JSON and existing diagnostic text remain legitimate workflow knowledge. Policy-only
  changes do not edit the adapter.

## Change-impact probe and obsolete paths

To change start policy (for example an explanatory rejection), inspect the domain
eligibility contract and the Start sequence in the application module. The narrow task
input and capability signatures expose effects, errors and the irreversible launch
boundary. Direct workflow fixtures reuse production codecs/preferences with small
external capabilities; UI connected tests remain necessary. A new input needs an outer
projection change. Codecs keep their outer dependencies.

Inventory completeness/stale-edge tests, TypeScript, resolved-import scans and production
knip guard against reintroducing removed lib/UI/thunk paths. Prompt aliases still used by
compatibility checks live at their feature-owned locations.

## Historical provenance

Historical provenance only, not a prerequisite or a source of execution authority.
The current guide owns behavior and compatibility requirements.

### Execution ownership

T0995 separated execution coordination, presentation and native authority, including
preservation of saved QA/review/deploy HITL gates on explicit Resume.

### Schema restoration and selected-workspace migration

T1131 restored the tracked tree from pre-T1045 commit
`9b7dab05288c1bb819c70aba09e0dd95fd39e6f6`, with enumerated safety, declaration,
release-history and test-tool exceptions.

T1182 converted the selected workspace's 41 completed schema2/3 records through a
separately reviewed, reversible data PR, then removed T1140/T1176 historical display
and timing projections. Converted records used ordinary task metadata for Done
details, recorded PRs and stored-start analytics. The mapping preserved failed CI
and retained running/blocked scheduler facts; it granted no Start/Resume, cleanup,
ownership, passing-check or release authority.

T1686 removed duplicated operational declarations and warnings from checklists.
The current ownership split is stated in
[Task state and schema compatibility](../kanban-workflows.md#task-state-and-schema-compatibility).
