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

This guide is influenced by the flow, feedback, and continual-learning framing in _The DevOps Handbook_ by Gene Kim, Jez Humble, Patrick Debois, and John Willis. Apply that framing contextually rather than copying a fixed process.

## Improve flow and finish work

- Limit work in progress and finish valuable work before opening more fronts. Expose queues, handoffs, and downstream overload rather than moving unfinished risk to another owner.
- Prefer small, complete, reviewable batches across commits, pull requests, integration steps, releases, migrations, and operational changes. Keep branches short-lived when repository policy supports it.
- Preserve one coherent outcome per batch. Do not invent universal size, age, or throughput thresholds; use local risk and evidence.
- Optimize end-to-end lead time and recoverability, not activity, utilization, or change volume in isolation.

## Small-batch planning and scope alarms

Plan one complete, coherent outcome that is independently verifiable, inspectable and economical to reject or revert. Keep WIP low and seek early operator feedback to expose misunderstandings and reduce blast radius. Many commits or checklist phases do not turn one giant delivery into small batches. Larger migrations should use independently safe staged deliveries, not one speculative redesign ticket.

- Judge intent, blast radius and independent validation/reversal, not file, line, time or throughput counts. A small behavior fix with directly relevant tests is a small batch; many files in one safe mechanical change need not be a redesign. Necessary tests and small, evidence-based task-needed repairs are not automatically scope expansion; existing bounded-repair/deviation authority, explicit exclusions and task-specific prereads still apply.
- If a simple request is interpreted as broad abstraction, interface/component restructuring or unrelated migration, clearly warn about the disproportionate interpretation and its review/reversal risk. Stop before finalizing that enlarged contract or continuing materially expanded implementation. Recommend corrected/minimal scope or independently deliverable tickets; do not automatically declare successors or start work.
- Proceed with one exceptional large task only after an explicit operator override responding to that warning. Record the exact approved boundary and override once in plan.md; expose a compact boundary and pointer from the execution packet. Silence, approval of the original narrow request, ordinary ticket creation, a start request or chain declaration is not that override.
- During execution, warn and stop before material expansion beyond the approved batch boundary; route any exceptional override through the same canonical record. This adds no mandatory coder skill read and waives no higher-priority constraints, protected-branch safety, failed guardrails or explicit human gates.

## Build quality in and shorten feedback

- Run the cheapest fast deterministic checks near the change, then add broader evidence as risk grows. Use repository-supported format, lint, type, test, build, dependency, and security checks.
- Treat meaningful failures as stop-the-line signals. Diagnose and repair broken shared paths instead of normalizing retries, passing defects downstream, or bypassing guardrails.
- Make failures actionable: preserve bounded context, identify the failing stage and owner, and keep secrets out of logs.
- Test observable behavior at the cheapest suitable level. Fast feedback should complement, not replace, the stronger integration and operational evidence required by the change.

## Early smoke and stable-head validation

Prefer cheap affected checks plus the build genuinely needed to exercise behavior, then **early risk-selected smoke**. Diagnose/fix and repeat affected checks/smoke until behavior stabilizes, before repeating expensive suites. Smoke must assert actual changed behavior and adjacent risks, not just build success, readiness/transport or an empty fixture. Use the repository recipe and smoke-testing evidence levels; native/macOS/artifact requirements and real smoke costs still bind.

At final delivery integrate/review current base and whole-branch/local/environment impact, refresh affected checks/current smoke, then publish on sufficient local evidence. Aim for one final expensive hosted validation on the stable PR head before checked merge. This cost/feedback preference is **not a mandatory stage machine**: early PR/hosted feedback and artifact smoke after its necessary build are valid; explain the tradeoff without waiving coverage/gates. [rh-task](../rh-task/SKILL.md#unified-run-contract) owns foreground bounded CI/checked merge/provider confirmation, retired unattended merging and asynchronous post-merge main monitoring.

A smoke-driven code correction after green CI needs fresh affected local checks/smoke and every applicable required hosted check successful on the resulting current PR head; old-head green stays history, never transfers. A same-code launcher/fixture/infrastructure refusal is diagnosed in its own layer: it does not alone invalidate unrelated valid same-head CI, but required smoke remains unsatisfied. Neutral base integration retains only demonstrably unaffected, source-qualified evidence; shared/adjacent/uncertain impact expands relevant validation. Later main-tip advancement alone does not demand endless sync/full-suite/smoke cycles. Actual conflict/compatibility, provider up-to-date/merge-queue and required integration-candidate checks still bind; no check-name shortcut or cross-head green cache.

These are prospective defaults. Stronger saved contracts require their legitimate owner/operator's deliberate scoped update, retaining old/new obligations and failures; never bulk-rewrite historical packets. Non-software work may explain N/A, not invent hosted success or CI onboarding authority.

## Smoke-design prerequisite

Before a new epic establishes its validation/smoke approach, or when establishing or materially adjusting smoke coverage, tooling or strategy (including existing-epic engineering intake), explicitly read `.agents/skills/smoke-testing/SKILL.md` with the read tool. Reuse applicable usable unchanged guidance and preserve advertised-path/selected-workspace ordered-plugin rules. Ordinary execution reads/uses the established applicable repository/task recipe, not a full-design reread; a missing recipe invokes that design guidance. Non-software concerns may be explicitly N/A. This is conditional, not a universal read for all engineering intake.

## Treat CI capacity as a development bottleneck

Heavy local/hosted suites, build contention, queues and process multiply across frequent parallel worktrees. Consider marginal runtime × frequency × concurrency alongside regression value; prefer cheaper fixtures only when they prove the same behavior. No universal budget, benchmark ritual or test cuts.

- Select evidence for the whole branch/incoming main, adjacent consumers, local dirty inputs and environment, not just the latest commit/diagnostic pass. Run new/changed tests, affected/adjacent regressions, selected type/lint/build guards and current smoke. Full local needs recorded necessity or an explicit obligation; targeted evidence permits publication with hosted CI pending.
- Sync triggers impact review, not automatic full rerun. Retain only demonstrably unchanged relevant inputs with original source basis; refresh affected checks/smoke and broaden for shared/config/dependency/uncertain impact. Never transfer old-head green or another session's results; isolate mutable worktree state.
- Explain tested source, selection/sufficiency, retained inputs, actual local/hosted scope/results and residual risk in trace/PR evidence. [rh-task's merge contract](../rh-task/SKILL.md#unified-run-contract) owns saved setup/fresh results: reviewed repos.md explicit repository/base CI yes/no and trusted required checks, refreshed only on operator request without recurring configuration discovery. CI=yes needs fresh exact-head/current-attempt/source success; explicit CI=no is hosted N/A, not tests passed or local validation certified. Missing/unknown/contradictory setup, live contradictions, failed guardrails and real provider/review/protection refusals remain gates; repository CI owns applicability/N/A. Pending/skipped/unavailable is not green.
- Apply [rh-task's failure/saved-obligation rules](../rh-task/SKILL.md#diagnosis-and-bounded-necessary-repair): retain original broad failures, diagnose substantive failures, never require a full retry just to erase red history. Stronger full/local-only/platform/build/artifact/smoke obligations need a legitimate scoped update before the next affected action, recording old/new scope, reason, authority/source and failed-run disposition. No historical migration; Linux cannot prove macOS.
- Speed grants no skipping/quarantine, weakened assertions, blind retry, protection bypass or HITL/release/close waiver. Commands retain their semantics; focused diagnostic success alone is insufficient final evidence.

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
