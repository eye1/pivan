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

Use this guide to improve engineering judgment, not to enforce a style school.

Make it possible for an agent with limited context to find where a decision lives, change it in one obvious place and test it without reading the whole stack. That matters more than polishing individual functions.

## Priority order

When principles compete, prefer:

1. safety, security and explicit policy;
2. correct behavior and stated requirements;
3. compatibility, data integrity and operational evidence;
4. repository conventions and the accepted task scope;
5. simple, cohesive, changeable design;
6. local elegance and style preferences.

Do not let subjective "cleanliness" override working behavior or expand a task into unrelated cleanup.

## Before changing code

- Stop and clarify rather than guess when public behavior, destructive effects, data ownership, security or scope is unclear.

## Separation of concerns first

Find the layer that owns the decision. Put policy there, not in each caller, adapter, view or persistence path. Keep boundary translations at the edge so a worker can change the decision without tracing vendor or wire details. Make dependency direction visible: stable policy should not depend on volatile delivery details unless the repository deliberately chooses that trade-off.

Add a layer, option or abstraction only for a need that exists now; never split just to satisfy a pattern.

Before adding a mechanism, consider [pragmatic-engineering](../pragmatic-engineering/SKILL.md) for examples of where reuse or deletion works better than another layer.

## Tests and feedback

- Test important success and failure behavior at the cheapest suitable level: unit, contract, integration, end-to-end or operational smoke.
- Assert observable outcomes, not private implementation details. For skills, prompts and docs, test text only for structure a consumer needs, references that must resolve, a concrete invariant with a named failure, or a protocol parsed by code. Do not pin sentences or paraphrased intent: losing the wording is not itself a failure. For scripts, configuration and stylesheets, prefer running the script, parsing the config or exercising the consumer to matching source fragments.
- Do not add one-time removal or migration "tombstone" tests that assert a deleted feature, symbol, prose sentence, UI element or legacy alias stays absent. Delete obsolete tests for removed behavior and verify the removal in review and diff; carrying retired names in tests guards no realistic regression. Reserve permanent negative assertions for genuine ongoing invariants and recurring hazards—such as security or trust boundaries, secret, demo or unintended bundle leaks, forbidden executable extensions in non-code packages, or generic unknown-target rejection.
- Keep tests deterministic, readable and useful when they fail. Fix flakiness at its cause; never skip, quarantine or weaken a test to get green without explicit approval.
- TDD is useful when it clarifies design or risk, not a universal prerequisite.
- Use the repository's formatting, lint, type, test, build and security automation. Do not invent thresholds or bypass failed guardrails.

## Errors, security and documentation

- Distinguish expected failures from defects. Keep useful context, never swallow failures silently, and never expose secrets or sensitive data in errors, logs or fixtures.
- Optimize only against an explicit target measured on a representative workload.
- Do not write comments that restate the code; let a name or a test say it.

## Review and refactoring

- Distinguish blocking defects from optional suggestions; style alone isn't a blocker when repository conventions are met. See [guardrails and outcome review](../delivery-engineering/SKILL.md#guardrails-and-outcome-review) for the operator's role.
- Demand stronger evidence for irreversible, security-sensitive, data-changing, concurrent or widely coupled changes.
- Keep refactoring behavior-preserving and validated. Separate risky cleanup from feature changes when that helps isolate regressions or makes rollback safer. Refactor for concrete design pressure, not to broaden scope.

## Forming a new epic

Name each workstream's outcome and owner, including who owns the data and trust boundaries. Prefer end-to-end slices over one workstream per technical layer.

## Avoid dogma

Do not require micro-functions, one class per concept, universal TDD, inheritance bans, fixed duplication counts, maximal abstraction, speculative optimization, style-only rewrites or unrelated cleanup.
