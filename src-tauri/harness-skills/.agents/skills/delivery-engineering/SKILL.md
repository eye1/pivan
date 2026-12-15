---
name: delivery-engineering
description: >
  Practical delivery engineering guidance for implementation where change flow,
  CI/build feedback, pipeline confidence, release safety, resilience, security
  and software supply chain, versioned operational assets, or production
  learning affects the outcome; also TRIGGER before engineering task planning
  (implementation/refactoring, including existing epics) or forming a new epic.
  Routes new-epic validation/smoke design and established or materially adjusted
  smoke coverage, tooling or strategy to the smoke-testing prerequisite.
---

# delivery-engineering — safe flow from change to learning

Optimize the whole path from an idea to safe, observable, reversible value—not one team's utilization or one pipeline stage. Safety, correctness, compatibility, explicit task/repository policy, and meaningful failed guardrails outrank delivery speed.

## Improve flow and finish work

Limit work in progress: finish one coherent, reviewable outcome before opening more fronts. Make queues, handoffs and overload visible instead of passing unfinished risk downstream. Prefer short-lived branches where policy allows. Judge end-to-end value and recoverability, not activity or universal size, age or throughput thresholds.

Before recommending automation, a cheaper model, or a workflow shortcut, name the current delivery bottleneck and what evidence points to it. Say what work the change removes and what it shifts to testing, review, integration, or the operator. Count designing tests and judging evidence as engineering work, not overhead. If the end-to-end benefit is unknown, call it a hypothesis, not a throughput gain.

## Small-batch planning and scope alarms

Plan outcomes that can be verified, inspected and rejected or reverted cheaply, and get early operator feedback. Many commits or phases do not make a giant delivery small. Prefer independently safe migration stages over speculative redesign.

Judge intent, blast radius and the cost of validation and reversal, not counts of files, lines or time. Necessary tests, bounded task-needed repairs and safe mechanical changes are not expansion by themselves.

When a simple request grows into broad abstraction, restructuring or an unrelated migration, **warn and stop before planning or implementing that expansion**. Explain the review and reversal risk and offer a minimal scope or separate deliveries. [task](../task/SKILL.md#material-scope-changes-require-operator-approval) owns what counts as approval and how it is recorded. [pragmatic-engineering](../pragmatic-engineering/SKILL.md) has recognition examples and simpler alternatives.

## Build quality in and shorten feedback

Use the repository's cheap, deterministic checks of observable behavior first, and broaden to integration and operational evidence as risk grows. A meaningful failure stops delivery: diagnose the shared cause, keep bounded non-secret context and name the failing stage. Fast feedback never replaces stronger evidence or guardrails, and retrying until green is not a fix.

## Early smoke and stable-head validation

This skill owns the validation sequence. Other guidance points here.

1. Run cheap checks for what changed, plus only the build needed to exercise it.
2. Smoke the actual changed behavior and its adjacent risks early, using the repository's smoke recipe. Build success, a ready server or an empty fixture is not behavior proof.
3. Fix and repeat the affected checks and smoke until behavior is stable, before running expensive suites again.
4. At final delivery, merge the current base and review the impact of the whole branch, the incoming base and local/environment inputs. Refresh what that impact touches.
5. Publish the PR on that targeted evidence; hosted CI can still be running.
6. Aim for one expensive hosted run on the stable PR head, then a checked merge. task owns CI waiting, merge and provider confirmation.

Edge rules:

- A code fix after green CI needs fresh affected checks/smoke and fresh required hosted checks on the new head. Green on an old head never carries over.
- A launcher, fixture or infrastructure failure on unchanged code is diagnosed in its own layer. It does not by itself invalidate valid CI for that head, but the required smoke is still unmet.
- Evidence from before a base sync counts only where the incoming change demonstrably does not affect it. Main moving on later does not require endless re-syncs; real conflicts, merge-queue and required integration checks still apply.
- This is a cost/feedback preference, not a mandatory stage machine. An early PR for feedback, or smoke that needs a CI-built artifact, is fine; explain the trade-off. Native/macOS/artifact requirements and stronger saved task obligations still apply, and only their owner or the operator can change them.

## Smoke-design prerequisite

Before a new epic sets its validation/smoke approach, or when smoke coverage, tooling or strategy is established or materially changed, read `.agents/skills/smoke-testing/SKILL.md` with the read tool. Ordinary runs use the existing repository/task smoke recipe; a missing recipe triggers the design guidance. Non-software concerns may be marked N/A.

## Treat CI capacity as a development bottleneck

Heavy suites, build contention and queues multiply across parallel worktrees. Weigh runtime × frequency × concurrency against regression value, and prefer cheaper fixtures only when they prove the same behavior. Use repository-specific recorded targets, not a universal budget; speed never justifies weakening or skipping tests.

Before establishing or materially changing CI, including Optimize CI work or new-epic CI design, read [ci-design](../ci-design/SKILL.md) for budget-first design and the risk-selected job catalogue. Ordinary execution uses its established repository recipe, without a full-design reread or new targets questionnaire.

For Git-heavy timing, remove the managed Git adapter overhead or report it before drawing performance conclusions. Use the [plain-Git timing recipe](https://github.com/eye1/pivan/blob/main/docs/development-testing.md#time-disposable-git-heavy-tests-without-the-managed-adapter) only for disposable tests.

Choose evidence for the whole branch and incoming base, not just the latest commit or a diagnostic pass. Say what was tested, why it is sufficient and what risk remains. Keep mutable build state isolated per worktree. A base sync calls for impact review, not an automatic full rerun; never reuse another session's or an old head's pass. A full local run needs a stated reason or an explicit saved obligation. Linux cannot prove macOS behavior.

[task](../task/SKILL.md#diagnosis-and-bounded-necessary-repair) owns failure handling, repair limits and changes to saved validation obligations; its [unified run contract](../task/SKILL.md#unified-run-contract) owns publication and merge gates.

## Integrate continuously and grow pipeline confidence

- Integrate frequently and keep the shared mainline releasable. Resolve integration failures quickly rather than accumulating branch divergence.
- Keep integration feedback understandable and diagnosable; CI layer selection and artifact-promotion design belong to [ci-design](../ci-design/SKILL.md). Exact commands, required checks, merge rules and release authority remain with repository and Pivan workflow guidance.

## Automate repeatably and make systems reproducible

- Automate repeatable build, test, configuration, migration, monitoring, and runbook work in reviewable, version-controlled forms.
- Prefer understandable automation with explicit inputs, outputs, ownership, failure behavior, and audit evidence over opaque cleverness.
- Pin or lock inputs where justified, control environment differences explicitly, and make artifacts and execution environments reconstructable enough for the repository's risk.
- Remove undocumented manual state. When a manual step is unavoidable, document its authority, preconditions, evidence, rollback, and future automation boundary.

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
- Shorten the path from an observed problem to a verified improvement. Fix small recurring friction before it becomes normalized toil or hidden risk.
- Use delivery measures to improve the system and test hypotheses, not to rank or punish individuals. Pair speed signals with quality, reliability, and outcome evidence.
- Treat incidents, near misses, failed changes, and successful recoveries as learning inputs without broadening ordinary coding work into a full incident-management program.

## Forming a new epic

From the delivery angle, before choosing workstreams: map the path from idea to operator value (queues, handoffs, owners); identify validation and pipeline needs, integration points and artifact/configuration ownership; surface migration, rollback, blast-radius and recovery risks; define operability, security and versioned-asset responsibilities; and decide how production or user feedback reaches the work. Split workstreams where ownership, independent validation, deployability, risk or sequencing justifies it. For non-software epics, mark delivery concerns N/A instead of inventing pipeline work. [epic](../epic/SKILL.md) owns the creation procedure.

## Boundaries with other guidance

- `clean-code` owns local software structure, naming, architecture, separation of concerns, and test-design judgment.
- Pivan operational skills and repository-local docs own task state, branches, exact validation commands, pull requests, CI requirements, release/deploy authority, protected-branch rules, and close procedure.
- This skill informs engineering task planning, implementation and epic design; it does not authorize production mutation, release, failed-check bypass, or process thresholds.
