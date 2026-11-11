---
name: pragmatic-engineering
description: >
  Recognize engineering choices that solve a larger or different problem than
  requested. Use during engineering planning, implementation and design review
  when considering abstractions, configuration, automation, semantic routing,
  extra validators or tests that may preserve unwanted behavior. Offers practical
  alternatives and counterexamples without a new enforcement workflow.
---

# Pragmatic engineering — solve the requested problem

## Sources and intent

Start with Gene Kim and **The DevOps Handbook**: [the Three Ways](https://itrevolution.com/articles/the-three-ways-principles-underpinning-devops/)
connect flow, feedback and learning. Judge the whole path to useful delivery:
short feedback exposes mistaken intent before review, operator correction and
rework multiply. Cheap code generation is not cheap delivery or operation. Robert C.
Martin's [Pattern Pushers](https://blog.cleancoder.com/uncle-bob/2015/07/05/PatternPushers.html)
warns against hunting for places to apply patterns: design serves a need.

This is original practical synthesis, not a claim of fresh complete-book reading
or that these authors prescribed AI-agent behavior. Supporting perspectives:
[Fowler on YAGNI](https://martinfowler.com/bliki/Yagni.html),
[Beck's simple design via Fowler](https://martinfowler.com/bliki/BeckDesignRules.html),
[Metz on the wrong abstraction](https://sandimetz.com/blog/2016/1/20/the-wrong-abstraction),
and [Google's review guidance](https://google.github.io/eng-practices/review/reviewer/looking-for.html).

## A useful question, not a form

**What requested outcome or demonstrated failure makes this mechanism necessary,
and what simpler alternative did we reject for what concrete reason?**

Use that question when a choice matters; do not add a mandatory report, score,
approval ledger or operator ceremony. Prefer the least complicated design that
preserves required behavior, safety, compatibility and evidence. Optimize total
comprehension, review, change and operating cost—not minimum lines or maximum
abstraction. Routine bounded choices remain local engineering judgment.

## Intent before mechanisms

Establish the user-visible change and the workflow that must stay unchanged before
choosing a design. Separate explicit requirements, observed constraints and your
proposals; a plausible suggestion or silence is not acceptance of a material
addition. Reuse settled decisions, and clarify only consequential unresolved choices.
A trivial fix needs a brief assessment, not an architecture ritual.

Inspect the relevant current seam before assigning responsibility. New structured
data need not create a new product lifecycle: a conversation-owned commitment can
remain conversational while tools persist it and views display it. Identify who
chooses and interprets meaning versus who stores, validates and presents it. A view
should not quietly become an assessment engine. Explicitly requested editing or
automation is legitimate scope; do not reject it merely because another task did.
[clean-code](../clean-code/SKILL.md#separation-of-concerns-first) owns boundary design;
[task formation](../rh-task/task-lifecycle.md#intent-first-engineering-formation)
owns the procedure, not a new semantic validator.

## Recognize the detour and choose a better alternative

- **The request has quietly become another product.** A small fix now needs new
  workflows, a platform or broad restructuring; many individually plausible steps
  hide cumulative scope inflation. Compare the whole outcome to the approved goal
  early, not only at code review. Prefer one complete, inspectable result; route
  material expansion through the existing scope-approval boundary. Splitting a
  giant redesign into commits does not make it small.
- **“We might need this later” is the main justification.** Extra layers, settings,
  modes and extension points incur implementation cost, delay useful work, add
  carrying cost to every later change, and need repair when the prediction is
  wrong (Fowler's YAGNI). Cheap generation removes none of those obligations;
  consider review and reversal cost too, as a practical application, not a quote.
  Implement the known case directly; keep a clear seam where change is actually
  likely. A demonstrated second consumer or required compatibility can justify
  an abstraction; hypothetical variants alone cannot.
- **A one-off operation is becoming permanent infrastructure.** A single-workspace
  format change grows a migration framework and a backlog of speculative cases.
  Inspect actual inputs, rehearse concrete invariants and use task-owned scratch
  when appropriate. Durable automation is worthwhile for demonstrated recurrence,
  recovery or risk—not simply because a script can be packaged.
- **Mechanics are smuggling in product policy.** A deterministic ranking rubric,
  content veto or mandatory preview changes what users may do, even if called
  validation. Ask whether that behavior was requested and who owns the judgment.
  Keep schemas, arithmetic and integrity checks mechanical; do not invent product
  rules under a safety-sounding name. Explicitly requested policy is legitimate;
  changing existing product or privacy semantics needs its proper approval.
- **Natural language is being treated as a declared protocol.** More keywords,
  regex branches and exception lists attempt to infer intent that the product
  delegates to a conversation-aware model. Keep that interpretation with its
  intended owner and validate the resulting structured action at execution.
  Regex for a real identifier grammar, a parser for declared syntax or a schema
  for tool arguments is useful—not the same mistake.
- **A second semantic judge repeats the first decision.** A planner understands
  “adjust that,” but a context-poor permission classifier rejects it. Another
  judge can add contradiction, latency and false rejection without controlling
  a concrete risk. Prefer one legitimate interpretation owner and focused
  clarification for ambiguity. This is not authority to remove credential,
  authorization, exact-target, data-integrity or concurrency checks; independent
  checks with distinct concrete responsibilities are not redundant.
- **“Simple” means fewer lines instead of a clearer result.** Beck's simple-design
  lens asks for correct required behavior, clear intent, no duplicated knowledge
  and few necessary elements. Removing a meaningful invariant or compressing
  distinct responsibilities is not simplicity; a small explicit boundary may
  improve comprehension even when it adds code.
- **The abstraction needs more exceptions than explanation.** Flags, parameters
  and special cases protect sunk cost rather than a shared concept (Metz's wrong
  abstraction). Consider
  separating coincidentally similar cases, tolerating local duplication or
  removing the wrong abstraction. A simpler explicit tradeoff can be better than
  precision whose machinery prevents the feature working—but accept changed
  semantics with the proper owner, not silently behind a simpler interface.
- **Tests prove the mechanism, not the requested result.** A perfectly tested
  rubric or veto may still be the wrong product. Review requirements and user
  outcomes alongside mechanical correctness; test observable accepted behavior
  and meaningful failure boundaries. If a test fossilizes rejected behavior,
  establish the legitimate requirement change before revising it. Never weaken
  assertions, quarantine tests or change expectations merely to manufacture green.
- **Optimization precedes a measured problem.** Caches, parallelism and clever
  shortcuts can add invalidation, ordering and recovery work. Start with the
  straightforward path and measure against a real target. Representative evidence
  of latency, volume or cost can justify optimization; faster code generation
  does not supply that evidence.

## Complexity that earns its keep

Preserve real trust boundaries, permissions, supported contracts, compatibility,
transactional integrity and isolated mutable state. At remote or concurrent
boundaries, necessary timeouts, cancellation, idempotency and bounded recovery
may be simpler to operate than their absence. Tests and useful refactoring are
not speculative features. Do not turn YAGNI into neglect of known risks.

An unavailable rejected output proves neither danger nor harmlessness. Keep
observed failures, diagnosis and unknowns separate; do not use a simplified
scenario as evidence that existing checks are safe to delete. The examples above
are recognition aids, not permission to change another system's policy.

## Keep the existing owners

[clean-code](../clean-code/SKILL.md) owns structure, responsibility boundaries and
test design; [delivery-engineering](../delivery-engineering/SKILL.md) owns small
batches, flow and validation sequencing. [rh-task](../rh-task/SKILL.md#material-scope-changes-require-operator-approval)
and task/repository policy own scope approval, execution and safety gates.
Use those rules rather than create another workflow. This guide authorizes no
runtime veto, check removal, policy change or failed-guardrail bypass.
