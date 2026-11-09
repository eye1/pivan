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

Limit WIP; finish one coherent, reviewable outcome before opening more fronts. Expose queues/handoffs/overload rather than transfer unfinished risk. Prefer short-lived branches where policy supports them. Judge end-to-end value and recoverability, not activity/volume or universal size/age/throughput thresholds.

## Small-batch planning and scope alarms

When a plan starts solving a larger or different problem, use
[pragmatic-engineering](../pragmatic-engineering/SKILL.md) for recognition examples
and simpler alternatives; this section remains the small-batch/scope-alarm owner.

Plan an independently verifiable, inspectable outcome that is economical to reject/revert; get early operator feedback. Many commits/phases do not make a giant delivery small. Prefer independently safe migration stages, not speculative redesign.

Judge intent, blast radius and validation/reversal, not counts of files/lines/time. Necessary tests, bounded task-needed repairs and safe mechanical changes are not automatically expansion; existing deviation/repair authority, exclusions and prereads bind.

When a simple request grows into broad abstraction, restructuring or unrelated migration, **warn and stop before finalizing/implementing that expansion**. Explain disproportionate review/reversal risk and offer minimal scope or independent deliveries; never automatically declare/start successors. One exceptional large task needs explicit operator override responding to that warning. Record exact boundary/consent once in plan and point from the execution packet. Silence, original-goal approval, creation/Start or chain declaration is not the override. Reassess cumulative expansion during execution under [rh-task's material-scope rule](../rh-task/SKILL.md#material-scope-changes-require-operator-approval). This adds no mandatory coder read or safety/guardrail/human-gate waiver.

## Build quality in and shorten feedback

Use repository-supported cheap deterministic checks of observable behavior, broadening to required integration/operational evidence as risk grows. Meaningful failures stop delivery: diagnose/repair shared paths, preserve bounded non-secret context and name the failing stage/owner. Fast feedback replaces neither stronger evidence nor guardrails; do not normalize retries or pass defects downstream.

## Early smoke and stable-head validation

Prefer cheap affected checks plus the build genuinely needed to exercise behavior, then **early risk-selected smoke**. Diagnose/fix and repeat affected checks/smoke until behavior stabilizes, before repeating expensive suites. Smoke must assert actual changed behavior and adjacent risks, not just build success, readiness/transport or an empty fixture. Use the repository recipe and smoke-testing evidence levels; native/macOS/artifact requirements and real smoke costs still bind.

At final delivery integrate/review current base and whole-branch/local/environment impact, refresh affected checks/current smoke, then publish on sufficient local evidence. Aim for one final expensive hosted validation on the stable PR head before checked merge. This cost/feedback preference is **not a mandatory stage machine**: early PR/hosted feedback and artifact smoke after its necessary build are valid; explain the tradeoff without waiving coverage/gates. [rh-task](../rh-task/SKILL.md#unified-run-contract) owns foreground bounded CI/checked merge/provider confirmation, retired unattended merging and asynchronous post-merge main monitoring.

A smoke-driven code correction after green CI needs fresh affected local checks/smoke and every applicable required hosted check successful on the resulting current PR head; old-head green stays history, never transfers. A same-code launcher/fixture/infrastructure refusal is diagnosed in its own layer: it does not alone invalidate unrelated valid same-head CI, but required smoke remains unsatisfied. Neutral base integration retains only demonstrably unaffected, source-qualified evidence; shared/adjacent/uncertain impact expands relevant validation. Later main-tip advancement alone does not demand endless sync/full-suite/smoke cycles. Actual conflict/compatibility, provider up-to-date/merge-queue and required integration-candidate checks still bind; no check-name shortcut or cross-head green cache.

These are prospective defaults. Stronger saved contracts require their legitimate owner/operator's deliberate scoped update, retaining old/new obligations and failures; never bulk-rewrite historical packets. Non-software work may explain N/A, not invent hosted success or CI onboarding authority.

## Smoke-design prerequisite

Before a new epic establishes its validation/smoke approach, or when establishing or materially adjusting smoke coverage, tooling or strategy (including existing-epic engineering intake), explicitly read `.agents/skills/smoke-testing/SKILL.md` with the read tool. Reuse applicable usable unchanged guidance and preserve advertised-path/selected-workspace ordered-plugin rules. Ordinary execution reads/uses the established applicable repository/task recipe, not a full-design reread; a missing recipe invokes that design guidance. Non-software concerns may be explicitly N/A. This is conditional, not a universal read for all engineering intake.

## Treat CI capacity as a development bottleneck

Heavy local/hosted suites, build contention, queues and process multiply across frequent parallel worktrees. Consider marginal runtime × frequency × concurrency alongside regression value; prefer cheaper fixtures only when they prove the same behavior. No universal budget, benchmark ritual or test cuts.

Select evidence for the whole branch/incoming base, adjacent/local/environment inputs—not only the latest commit or diagnostic pass. Explain tested source, sufficiency, retained-input basis, actual local/hosted results and residual risk. Keep mutable worktree state isolated. Sync prompts impact review, not full rerun; retained evidence needs demonstrably unchanged relevant inputs, never another session's pass or old-head green.

Apply [rh-task's validation/failure/saved-obligation contract](../rh-task/SKILL.md#diagnosis-and-bounded-necessary-repair) and [publication/required-merge split](../rh-task/SKILL.md#unified-run-contract), rather than duplicate their gates here. New/changed and adjacent tests, selected guards/current smoke remain required; full local needs necessity or explicit obligation. Failed broad runs stay failed; explicit stronger obligations need legitimate scoped updates, not historical migration. Linux cannot prove macOS. Speed authorizes no test weakening/quarantine, blind retries, protection bypass or human-gate waiver; focused success alone is insufficient.

## Integrate continuously and grow pipeline confidence

- Integrate frequently and keep the shared mainline releasable. Resolve integration failures quickly rather than accumulating branch divergence.
- Arrange pipeline stages to add confidence from cheap focused checks toward broader build, integration, security, compatibility, and smoke evidence where applicable.
- Build an artifact once and preserve its identity through environments when repository tooling supports that model. Avoid silently rebuilding different inputs for promotion.
- Keep pipeline behavior understandable, deterministic where practical, and diagnosable. Exact commands, required checks, merge rules, and release authority belong to repository and Pivan workflow guidance.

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

Before selecting responsibility and workstream boundaries, apply the smoke-design prerequisite above before establishing the validation/smoke approach:

1. Map the path from idea to production or operator value, including queues, handoffs, bottlenecks, and owners.
2. Identify validation and pipeline needs, integration points, artifact/configuration ownership, and reproducibility boundaries.
3. Surface compatibility, migration, activation, rollback, roll-forward, blast-radius, and recovery risks.
4. Define applicable operability, security, supply-chain, and versioned-asset responsibilities.
5. Decide how production/user feedback will reach the work and how learning changes priorities or design.
6. Split workstreams where ownership, independent validation, deployability, risk, or sequencing justifies it.

For non-software epics, mark delivery concerns not applicable rather than forcing artificial pipeline or operations work.

## Boundaries with other guidance

- `clean-code` owns local software structure, naming, architecture, separation of concerns, and test-design judgment.
- Pivan operational skills and repository-local docs own task state, branches, exact validation commands, pull requests, CI requirements, release/deploy authority, protected-branch rules, and close procedure.
- This skill informs engineering task planning, implementation and epic design; it does not authorize production mutation, release, failed-check bypass, or process thresholds.
