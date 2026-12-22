---
name: delivery-engineering
description: >
  TRIGGER before engineering planning (including refactors), forming an epic,
  or implementation affecting delivery, CI, releases, resilience, security,
  supply chain, operational assets or production learning. Routes new or
  materially changed smoke design to the smoke-testing prerequisite.
---

# delivery-engineering — safe flow from change to learning

Optimize the whole path from an idea to safe, observable, reversible value—not one team's utilization or one pipeline stage. Safety, correctness, compatibility, explicit task/repository policy, and meaningful failed guardrails outrank delivery speed.

## Improve flow and finish work

Finish one coherent outcome before opening more fronts. Expose queues, handoffs and overload; don't pass unfinished risk downstream. Prefer short-lived branches where allowed. Judge end-to-end value and recoverability, not activity or fixed size, age or throughput targets.

Before proposing automation, a cheaper model or a shortcut, name the bottleneck and its evidence. Say what work goes away and what shifts to testing, review, integration or the operator. Designing tests and judging evidence are engineering work. Unknown benefits are hypotheses, not gains.

## Small-batch planning and scope alarms

Get early operator feedback on outcomes that are cheap to verify, inspect, reject or revert. Many commits or phases don't make a giant delivery small. Prefer independently safe migration stages over speculative redesign. Needed tests, bounded repairs and safe mechanical changes are not expansion by themselves.

Judge intent, blast radius and validation cost, not file or line counts. If a simple request grows into broad abstraction, restructuring or unrelated migration, **stop before planning or implementing the expansion**. Explain the added risk and reversal cost; offer a minimal scope or separate deliveries. [task](../task/SKILL.md#material-scope-changes-require-operator-approval) owns approval; [pragmatic-engineering](../pragmatic-engineering/SKILL.md) gives examples.

**Check unfamiliar ground against primary sources.** When a plan depends on platform, API, library or service behaviour you have not verified, such as a new concept, an unfamiliar or recently changed API, or version- or platform-specific behaviour, read the vendor's documentation or source before choosing an approach, and note what decided it. Treat memory as a hypothesis: if a wrong guess would cost a failed build, a stop or a round of rework, the lookup is cheaper. Skip the research when the behaviour is already proven in this codebase or is long-established and stable. Routine work needs no research step.

## Guardrails and outcome review

- In Pivan, the operator reviews outcomes and statistics: the handoff, changed files, per-category change size, CI and guardrail results, and periodic trends. Reading individual lines is selective and never assumed.
- Guardrails, ratchets and automation carry correctness. Never count on a reviewer to catch a defect. If only reading the diff would catch a risk, cover it with a check, ratchet or test, or name it as uncovered in the handoff.
- Size and split PRs by risk, rollback, CI cost and conflict surface, not by how much a person can read.
- In [handoffs and PR descriptions](../gh-git/SKILL.md#opening-and-updating-prs), give intent, changes by category, guardrail coverage and uncovered risks. Call out unusual shapes: large test deletions, safety-code edits, shipped-skill growth, or guardrail or ratchet baseline changes.
- The agent still reviews the whole branch before publication. The optional `reviewPr` human gate still pauses before merge so the operator can inspect the outcome.
- Record qualifying recurring risks through the [friction sweep](../task/task-state.md#0-friction--learning-scan-mandatory) and use [existing intake](../task/task-create.md#where-improvements-belong) to propose guardrails, not more review ceremony.

## Build quality in and shorten feedback

Start with cheap, deterministic behavior checks; add integration and operational evidence as risk grows. A meaningful failure stops delivery: diagnose the cause, retain bounded non-secret context and name the failing stage. Fast feedback doesn't replace stronger evidence or guardrails; retrying until green isn't a fix.

## Early smoke and stable-head validation

This skill owns the validation sequence. Other guidance points here.

1. Run cheap checks for what changed, plus only the build needed to exercise it.
2. Smoke the actual changed behavior and its adjacent risks early, using the repository's smoke recipe. Build success, a ready server or an empty fixture is not behavior proof.
3. Fix and repeat the affected checks and smoke until behavior is stable, before running expensive suites again.
4. At final delivery, merge the current base and review the impact of the whole branch, the incoming base and local/environment inputs. Refresh what that impact touches.
5. Publish the PR on that targeted evidence; hosted CI can still be running.
6. Aim for one expensive hosted run on the stable PR head, then a checked merge. task owns CI waiting, merge and provider confirmation.

Edge rules:

- After a code fix, repeat affected checks and smoke and get required CI on the new head. Old-head CI never carries over.
- Diagnose launcher, fixture and infrastructure failures in their own layer. On unchanged code they don't invalidate valid CI, but required smoke is still unmet.
- Retain pre-sync evidence only for demonstrably unaffected inputs. Main moving later doesn't require repeated syncs, but conflicts, merge-queue and integration checks still bind.
- This sequence isn't a stage machine. Explain early PRs for feedback or smoke on CI-built artifacts. Native, macOS, artifact and stronger saved obligations still bind; only their owner or the operator can change them.

## Smoke-design prerequisite

Before a new epic sets its validation/smoke approach, or when smoke coverage, tooling or strategy is established or materially changed, read `.agents/skills/smoke-testing/SKILL.md` with the read tool. Ordinary runs use the existing repository/task smoke recipe; a missing recipe triggers the design guidance. Non-software concerns may be marked N/A.

## Treat CI capacity as a development bottleneck

Heavy suites, build contention and queues multiply across parallel worktrees. Weigh runtime × frequency × concurrency against regression value, and prefer cheaper fixtures only when they prove the same behavior. Use repository-specific recorded targets, not a universal budget; speed never justifies weakening or skipping tests.

Before establishing or materially changing CI, including Optimize CI work or new-epic CI design, read [ci-design](../ci-design/SKILL.md) for budget-first design and the risk-selected job catalogue.

For Git-heavy timing, remove the managed Git adapter overhead or report it before drawing performance conclusions. Use the [plain-Git timing recipe](https://github.com/eye1/pivan/blob/main/docs/development-testing.md#time-disposable-git-heavy-tests-without-the-managed-adapter) only for disposable tests.

Choose evidence for the whole branch and incoming base, not just the latest commit or a diagnostic pass. Say what was tested, why it is sufficient and what risk remains. Keep mutable build state isolated per worktree. A base sync calls for impact review, not an automatic full rerun; never reuse another session's or an old head's pass. A full local run needs a stated reason or an explicit saved obligation. Linux cannot prove macOS behavior.

[task](../task/SKILL.md#diagnosis-and-bounded-necessary-repair) owns failure handling, repair limits and changes to saved validation obligations; its [unified run contract](../task/SKILL.md#unified-run-contract) owns publication and merge gates.

## Integrate continuously and grow pipeline confidence

- Keep integration feedback understandable and diagnosable; CI layer selection and artifact-promotion design belong to [ci-design](../ci-design/SKILL.md). Exact commands, required checks, merge rules and release authority remain with repository and Pivan workflow guidance.

## Automate repeatably and make systems reproducible

- Automate repeatable build, test, configuration, migration, monitoring and runbook work in inspectable, version-controlled forms.
- Make inputs, outputs, ownership, failure behavior and audit evidence explicit. Pin or lock inputs where justified, control environment differences and make artifacts and environments reconstructable for the repository's risk.
- Remove undocumented manual state. For unavoidable manual steps, document authority, preconditions, evidence, rollback and what can be automated later.

## Design safe and reversible change

- Define compatibility, activation, rollback, and roll-forward before risky changes. Separate deployment from activation when that lowers risk.
- Stage producer, consumer, schema, data, and configuration transitions when they cannot move atomically. Prefer incremental or expand-contract migrations where applicable.
- Limit blast radius with the repository-supported release mechanism; do not prescribe one branching, flagging, canary, or rollout technique universally.
- Know when rollback is safe and when a forward fix is safer because state or compatibility has advanced.

## Handle failure deliberately

At remote, concurrent, resource-sensitive, or long-running boundaries, decide explicitly whether the context needs:

- timeouts and cancellation;
- bounded retries with backoff and jitter;
- idempotency and duplicate protection;
- concurrency, memory, queue, and other resource limits;
- isolation, circuit breaking, load shedding, or graceful degradation.

Unbounded retries and hidden queues can amplify failures. Add resilience mechanics only for a concrete failure mode and verify their behavior.

## Integrate security and supply-chain safety

- Validate untrusted inputs early, apply least privilege, protect secrets, and keep security feedback in normal engineering flow.
- Track, lock, scan, update, and remove dependencies deliberately. Pin CI actions, tools, or images when the repository's threat model justifies it.
- Protect build infrastructure and provenance. Verify or sign artifacts when policy requires it, and preserve traceability from reviewed source to delivered artifact.
- Defer exact controls and risk acceptance to repository security policy; delivery speed never authorizes a bypass.

## Version what operates the system

When applicable, controlled sources should reconstruct the assets needed to build, release, observe, and recover the system: source, infrastructure and configuration, migrations, pipelines, dashboards and alerts, runbooks, scripts, dependency metadata, and relevant policies. Keep environment-specific secrets outside source while versioning their schemas and required references.

## Learn from production and improve daily

- Make safe logs, metrics, traces, errors, support signals, and relevant business/user feedback available to the people changing the system.
- Use delivery measures to improve the system and test hypotheses, not to rank or punish individuals. Pair speed signals with quality, reliability, and outcome evidence.

## Forming a new epic

Before choosing workstreams, map the path to value (queues, handoffs, owners), validation, pipelines and integration points. Assign artifact, configuration, operational, security and versioned-asset ownership. Identify migration, rollback, blast-radius and recovery risks and route production and user feedback. Split by ownership, independent validation, deployability, risk or sequencing. Mark inapplicable non-software concerns N/A. [epic](../epic/SKILL.md) owns creation.

## Boundaries with other guidance

- `clean-code` owns software structure, naming, architecture, separation of concerns and test design.
- Operational skills and repo docs own task state, branches, validation commands, PRs, CI, branch protections, release/deploy authority and close.
- This skill guides planning and implementation; it authorizes no production mutation, release, failed-check bypass or process threshold.
