---
name: clean-code
description: >
  Practical, non-dogmatic engineering guidance for coding, implementation,
  refactoring, architecture and boundary design, design-quality review, and
  new-epic creation. TRIGGER before writing or restructuring code, tests,
  scripts, schemas, build/config implementation, or packaged behavior; when
  evaluating separation of concerns; and before defining a new epic's
  responsibility and workstream boundaries.
---

# clean-code — changeable, verifiable, operable software

Use this guide to improve engineering judgment, not to enforce a style school. Optimize for software that another person can understand, verify, change, deploy and operate safely.

Related owners: [pragmatic-engineering](../pragmatic-engineering/SKILL.md) owns warning signs of speculative layers, hidden policy and tests that preserve unwanted behavior. [delivery-engineering](../delivery-engineering/SKILL.md) owns rollout, rollback, migration staging, resilience mechanics (timeouts, retries, idempotency, limits) and validation sequencing. This skill owns local structure, responsibility boundaries, API/data contracts and test design.

## Priority order

When principles compete, prefer:

1. safety, security and explicit policy;
2. correct behavior and stated requirements;
3. compatibility, data integrity and operational evidence;
4. repository conventions and the accepted task scope;
5. simple, cohesive, changeable design;
6. local elegance and style preferences.

Ask what change pressure or failure risk a design addresses. Do not let subjective "cleanliness" override working behavior or expand a task into unrelated cleanup.

## Before changing code

- Confirm the required behavior, invariants, non-goals and compatibility constraints.
- Identify who owns the behavior, where its trust and architectural boundaries are, and which concerns should stay independent.
- Enumerate the important success, failure, cancellation, timeout, data, security and rollback cases.
- Choose the cheapest test and evidence levels that can prove the change.
- Select the smallest reversible design that meets the requirement.
- Stop and clarify rather than guess when public behavior, destructive effects, data ownership, security or scope is unclear.

## Separation of concerns first

Separate by cohesive responsibility and reason to change, not by file, function, class or layer counts.

- Give each unit one primary responsibility and a clear owner. Keep what changes together close together; keep unrelated change drivers apart.
- Keep domain policy out of UI rendering, frameworks, persistence, transport and vendor mechanics. Translate at explicit boundaries instead of leaking wire or framework details inward.
- Make dependency direction visible: stable policy should not depend on volatile delivery details unless the repository deliberately chooses that trade-off.
- Keep orchestration thin enough that decisions, side effects and failure handling can be understood and tested separately.
- Add a boundary only when it protects a real responsibility, change cadence, test seam, trust boundary or ownership handoff; do not split merely to satisfy a pattern.

## Simple, coherent design

- Name things by domain meaning. Avoid vague buckets such as `utils`, and comments that compensate for inaccurate names.
- Keep inputs, outputs, state changes and side effects explicit. Prefer shallow, unsurprising control flow over clever compression.
- Make units small enough to understand in context, without arbitrary line, parameter or function-size limits.
- Remove duplicated _knowledge_ that is likely to diverge, not every repeated token. Tolerate local repetition until the shared concept and its variation points are understood.
- Handle known requirements with the simplest design; leave speculative abstraction, configuration and optimization out (see pragmatic-engineering).

## Boundaries, APIs and data

- Validate untrusted input at the trust boundary and return precise, actionable failures.
- Make invalid states hard to represent through types, constructors, schemas and explicit state transitions where the benefit justifies the complexity.
- Define API contracts by observable behavior: accepted input, output, errors, idempotency, ordering, compatibility and side effects. Expose the smallest stable contract that supports real use; hide details callers should not coordinate.
- Use dependency inversion when it materially improves testability, replaceability or policy independence, not for every dependency.
- Give serialization, time, concurrency and partial failure deliberate semantics at the boundary.

## Tests and feedback

- Test important success and failure behavior at the cheapest suitable level: unit, contract, integration, end-to-end or operational smoke.
- Assert observable outcomes, not private implementation details. For skills, prompts and docs, test text only for structure a consumer needs, references that must resolve, a concrete invariant with a named failure, or a protocol parsed by code. Do not pin sentences or paraphrased intent: losing the wording is not itself a failure. For scripts, configuration and stylesheets, prefer running the script, parsing the config or exercising the consumer to matching source fragments.
- Do not add one-time removal or migration "tombstone" tests that assert a deleted feature, symbol, prose sentence, UI element or legacy alias stays absent. Delete obsolete tests for removed behavior and verify the removal in review and diff; carrying retired names in tests guards no realistic regression. Reserve permanent negative assertions for genuine ongoing invariants and recurring hazards—such as security or trust boundaries, secret, demo or unintended bundle leaks, forbidden executable extensions in non-code packages, or generic unknown-target rejection.
- Keep tests deterministic, readable and useful when they fail. Fix flakiness at its cause; never skip, quarantine or weaken a test to get green without explicit approval.
- TDD is useful when it clarifies design or risk, not a universal prerequisite.
- Use the repository's formatting, lint, type, test, build and security automation. Do not invent thresholds or bypass failed guardrails.

## Errors, security and documentation

- Distinguish expected failures from defects. Keep useful context, never swallow failures silently, and never expose secrets or sensitive data in errors, logs or fixtures.
- Emit bounded, structured diagnostics that say what failed, where, and with which safe correlation context.
- Parameterize commands and queries, encode output for its sink, default to least privilege, and keep authentication separate from authorization.
- Document decisions, constraints, invariants, public contracts, failure modes and recovery, not a prose copy of obvious code.
- Optimize only against an explicit target measured on a representative workload.

## Review and refactoring

- In your self-review, check correctness, requirements, simplicity, security, compatibility, tests, readability, data effects and operational impact. Distinguish blocking defects from optional suggestions; style alone isn't a blocker when repository conventions are met. See [guardrails and outcome review](../delivery-engineering/SKILL.md#guardrails-and-outcome-review) for the operator's role.
- Keep intent and risk visible in focused diffs. Demand stronger evidence for irreversible, security-sensitive, data-changing, concurrent or widely coupled changes.
- Keep refactoring behavior-preserving and validated. Separate risky cleanup from feature changes when that helps isolate regressions or makes rollback safer. Refactor for concrete design pressure, not to broaden scope.

## Heuristics, not laws

SOLID, DRY, KISS, YAGNI, composition over inheritance, least surprise, fail fast and illegal-state prevention are useful questions about design pressure, not rules. Apply one only when it improves the local outcome and evidence.

## Forming a new epic

From this skill's angle, define the outcome, responsibility boundary, owner and non-goals; identify cohesive domain and operational seams, data ownership and trust boundaries; and split workstreams only where ownership, risk, sequencing or independently verifiable outcomes justify it. Prefer end-to-end slices over one workstream per technical layer. Delivery and smoke concerns belong to their own skills.

## Avoid dogma

Do not require micro-functions, one class per concept, universal TDD, inheritance bans, fixed duplication counts, maximal abstraction, speculative optimization, style-only rewrites or unrelated cleanup. The right design is the least complicated one that satisfies the behavior, boundaries, evidence and operational obligations of the current change.
