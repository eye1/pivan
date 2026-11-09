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

Use this guide to improve engineering judgment, not to enforce a style school. Optimize for software that another person can understand, verify, change, deploy, and operate safely.

For concrete warning signs of speculative layers, hidden policy or tests preserving
unwanted behavior during design/implementation review, use
[pragmatic-engineering](../pragmatic-engineering/SKILL.md).

## Priority order

When principles compete, prefer:

1. safety, security, and explicit policy;
2. correct behavior and stated requirements;
3. compatibility, data integrity, and operational evidence;
4. repository conventions and the accepted task scope;
5. simple, cohesive, changeable design;
6. local elegance and style preferences.

Ask what change pressure or failure risk a design addresses. Do not make subjective “cleanliness” override working behavior or expand a task into unrelated cleanup.

## Before changing code

- Confirm the required behavior, invariants, non-goals, and compatibility constraints.
- Identify who owns the behavior, where its trust and architectural boundaries are, and which concerns should remain independent.
- Enumerate important success, failure, cancellation, timeout, data, security, and rollback cases.
- Choose the cheapest test and evidence levels that can prove the change.
- Select the smallest reversible design that meets the requirement without speculative extension points.
- Stop and clarify rather than guessing when public behavior, destructive effects, data ownership, security, or scope is unclear.

## Separation of concerns first

Separate concerns by cohesive responsibility and reason to change, not by arbitrary file, function, class, or layer counts.

- Give a unit one primary responsibility and a clear owner. Keep behavior that changes together close together; keep unrelated change drivers apart.
- Isolate domain policy from UI rendering, frameworks, persistence, transport, and vendor mechanics. Translate at explicit boundaries rather than leaking framework or wire details inward.
- Make dependency direction visible. Stable policy should not depend on volatile delivery details unless the repository deliberately chooses that trade-off.
- Keep orchestration thin enough that domain decisions, side effects, and failure handling can be understood and tested independently.
- Avoid modules, files, epics, or workstreams that mix unrelated owners, rollout paths, risks, or operational lifecycles.
- Do not split merely to satisfy a pattern. Add a boundary when it protects a real responsibility, change cadence, test seam, trust boundary, replaceability need, or ownership handoff.

## Simple, coherent design

- Prefer intent-revealing names based on domain meaning. Avoid vague buckets such as `utils`, misleading abstractions, and comments that compensate for inaccurate names.
- Keep inputs, outputs, state changes, and side effects explicit. Favor shallow, unsurprising control flow over clever compression.
- Make units small enough to understand in context, but apply no arbitrary line, parameter, or function-size limit.
- Prefer composition and focused interfaces when they reduce coupling. Do not introduce indirection merely to appear extensible.
- Remove duplicated knowledge, not every repeated token. Tolerate local repetition until the stable shared concept and its variation points are understood.
- Choose the simplest design that handles known requirements. Avoid speculative abstraction, configuration, generalization, and optimization.

## Boundaries, APIs, and data

- Validate untrusted or external input at the trust boundary and return precise, actionable failures.
- Make invalid states difficult to represent through types, constructors, schemas, constraints, and explicit state transitions where the benefit justifies the complexity.
- Define API contracts around observable behavior: accepted input, output, errors, idempotency, ordering, compatibility, and side effects.
- Hide implementation details that callers should not coordinate. Expose the smallest stable contract that supports real use cases.
- Apply dependency inversion when it materially improves testability, replaceability, or policy independence—not automatically for every dependency.
- Treat migrations, serialization, time, concurrency, retries, and partial failure as boundary concerns that need deliberate semantics.

## Verify behavior and automate feedback

- Test important success and failure behavior at the cheapest suitable level: pure/unit, contract, integration, end-to-end, or operational smoke.
- Assert observable outcomes rather than private implementation details unless the implementation is itself the contract.
- Keep tests deterministic, readable, isolated at the right boundary, and useful during failure diagnosis. Fix or quarantine flakiness rather than normalizing retries.
- TDD can be useful when it clarifies design or risk, but it is optional—not a universal prerequisite for a correct change.
- Use repository-supported formatting, linting, type, test, build, dependency, and security automation. Do not invent thresholds or bypass failed guardrails.

## Review for outcomes

Review correctness, requirement coverage, simplicity, security, compatibility, tests, readability, data effects, and operational impact. Distinguish blocking defects from optional suggestions. Personal style alone is not a valid blocker when automated conventions and the repository contract are met.

Prefer focused diffs that make intent and risk reviewable. Require stronger evidence for irreversible, security-sensitive, data-changing, concurrent, or widely coupled changes.

## Deliver and refactor safely

- Make small, complete, reversible changes with a clear rollback or forward-fix path.
- Keep structural refactoring behavior-preserving and validate that behavior. Separate risky cleanup from feature changes when doing so improves review or rollback.
- Refactor continuously where the active change reveals a concrete design pressure; do not invoke a “Boy Scout Rule” to broaden scope.
- Preserve compatibility or provide an explicit migration. Stage changes when producers, consumers, data, or deployment cannot move atomically.

## Errors, observability, and security

- Distinguish expected failures from defects. Preserve useful context without exposing secrets or sensitive data; do not silently swallow failures.
- Define timeout, retry, backoff, idempotency, cancellation, and partial-success behavior where remote or long-running work exists.
- Emit structured, bounded diagnostic signals that answer what failed, where, and with which safe correlation context. Make important state and health observable before production incidents.
- Validate untrusted input, parameterize commands and queries, encode output for its sink, and default to least privilege.
- Keep authentication separate from authorization. Protect credentials, tokens, personal data, logs, fixtures, and error messages throughout their lifecycle.

## Documentation, performance, and ownership

- Document decisions, constraints, invariants, public contracts, failure modes, migrations, and operational recovery—not a prose copy of obvious code.
- Measure performance against an explicit target and representative workload before optimizing. Preserve readability unless evidence justifies the trade-off.
- Understand how the change is built, deployed, migrated, monitored, restored, and handled during incidents. Production ownership continues after merge.

## Contextual heuristics, not laws

Use these as questions that expose design pressure:

- **Single Responsibility:** does this unit have one cohesive responsibility and primary reason to change?
- **Open/Closed:** can a known variation be added without destabilizing proven behavior, and is that variation real?
- **Liskov Substitution:** can implementations honor the same observable contract without surprising callers?
- **Interface Segregation:** can consumers depend only on capabilities they need?
- **Dependency Inversion:** should policy depend on a stable abstraction rather than a volatile detail?
- **DRY:** is duplicated knowledge likely to diverge? Do not merge coincidentally similar code.
- **KISS:** is there a simpler design that still handles the known risks?
- **YAGNI:** is this extension point required now or supported by concrete near-term evidence?
- **Composition over inheritance:** would explicit collaboration avoid rigid or surprising coupling?
- **Least surprise:** will names, defaults, side effects, and failures match a reasonable caller's expectations?
- **Fail fast:** can an invalid condition be rejected closer to its source without harming resilience or recovery?
- **Illegal-state prevention:** can types or state transitions eliminate a meaningful class of defects?
- **Explicit behavior:** would making ownership, dependencies, effects, or failure semantics visible reduce ambiguity?

Robert C. Martin's Clean Code, SOLID, and Clean Architecture ideas are useful influences, not universal laws. Apply the heuristic only when it improves the local outcome and evidence.

## Forming a new epic

Before selecting epic workstreams:

1. Define the user/operator outcome, responsibility boundary, owner, and non-goals.
2. Identify cohesive domain and operational seams, existing systems, integrations, and dependency direction.
3. Surface data ownership, trust/security boundaries, migrations, compatibility, and failure risks.
4. Choose behavior-test and validation strategies, observability, rollout, rollback, and incident ownership.
5. Split workstreams where ownership, deployability, risk, sequencing, or independently verifiable outcomes justify it.

Do not force one epic or workstream per technical layer, module, or speculative future component. Prefer end-to-end slices when they keep one outcome cohesive; isolate foundational work only when it has an explicit consumer and acceptance boundary.

## Avoid dogma

Do not require micro-functions, one class per concept, universal TDD, inheritance bans, fixed duplication counts, maximal abstraction, speculative optimization, style-only rewrites, or unrelated cleanup. The right design is the least complicated one that satisfies the behavior, boundaries, evidence, and operational obligations of the current change.
