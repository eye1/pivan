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

Judge the whole path to useful delivery: short feedback exposes mistaken intent
before review, operator correction and rework multiply, and cheap code generation
is not cheap delivery or operation. Design serves a need; do not hunt for places to
apply patterns. Influences (a practical synthesis, not their prescription for AI
agents): [the Three Ways](https://itrevolution.com/articles/the-three-ways-principles-underpinning-devops/),
[Pattern Pushers](https://blog.cleancoder.com/uncle-bob/2015/07/05/PatternPushers.html),
[YAGNI](https://martinfowler.com/bliki/Yagni.html),
[Beck's simple design](https://martinfowler.com/bliki/BeckDesignRules.html),
[the wrong abstraction](https://sandimetz.com/blog/2016/1/20/the-wrong-abstraction),
[Google review guidance](https://google.github.io/eng-practices/review/reviewer/looking-for.html).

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

Inspect the relevant current seam before assigning responsibility. Identify who
chooses and interprets meaning versus who stores, validates and presents it. New
structured data need not create a new product lifecycle: for example, if the model
and operator agree a plan in conversation, a tool can save it and a view can show
it, without the view starting to grade or veto plans. Explicitly requested editing or
automation is legitimate scope; do not reject it merely because another task did.
[clean-code](../clean-code/SKILL.md#separation-of-concerns-first) owns boundary design;
[task formation](../task/task-create.md#intent-first-engineering-formation)
owns the procedure, not a new semantic validator.

## When to automate and when to keep AI judgment

Building a helper, requiring it and extending it are separate decisions. Compare
cost and reliability over its lifetime with an AI agent using existing tools.
How often does the work recur, how much does it vary, and what would a mistake
cost? Weigh time and model usage saved against design, testing, review, rollout,
maintenance, recovery and operator interruptions. Treat unproven savings as a
[hypothesis](../delivery-engineering/SKILL.md#improve-flow-and-finish-work).
Favor small operations with explicit inputs, observable effects and errors that
distinguish no change from partial or unknown results.

- **Keep diagnosis with the agent.** A checker reports “no progress” when a
  broader test run fails after a focused pass. Compare the tests and logs before
  accepting that explanation: the earlier run may never have exercised the failing
  case. If fixes keep piling up, revisit the requirement. Could we keep the
  tests but simplify or retire the progress rule, or limit it to comparable runs?
- **Prefer a helper for routine work.** A report publisher saves repeated steps
  but lacks support for one format. Unsupported need not mean unsafe, but refusal
  grants no permission. If an upload timed out or partly succeeded, reconcile
  what reached the destination first; never replay blindly. A direct upload is
  an option only if explicitly supported and authorized, with equivalent target
  and access checks. Verify the published result.
- **Require the tool for an independent safeguard.** A checkout lease excludes a
  second writer. An agent seeing an idle checkout cannot prevent another writer
  from starting. If the lease is denied, stop the write; another command would
  bypass the protection.

## Recognize the detour and choose a better alternative

- **The request has quietly become another product.** A small fix now needs new
  workflows, a platform or broad restructuring; many individually plausible steps
  hide cumulative scope inflation. Compare the whole outcome to the approved goal
  early, not only in the agent's final branch review. Prefer one complete,
  inspectable result; route material expansion through the existing scope-approval
  boundary. Splitting a giant redesign into commits does not make it small.
- **“We might need this later” is the main justification.** Extra layers, settings,
  modes and extension points incur implementation cost, delay useful work, add
  carrying cost to every later change, and need repair when the prediction is
  wrong (Fowler's YAGNI). Cheap generation removes none of those obligations;
  consider the cost of verifying and reverting the change too.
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
- **Model prose is being parsed to drive state.** Code scrapes a non-deterministic
  model's free text (status words, “done” markers, verdict lines) to decide state,
  routing or completion; wording drifts, misses are silent and each fix adds a
  pattern. Prefer a channel the producer must use (a schema, tool call or CLI
  command validated at execution), or leave the judgment with the operator or a
  conversation-aware model; the harness should not mechanically decide semantic
  progress such as task or lane completion. Scraping suits only a closed token
  set with loud failure and harmless misses, or advisory output with a bounded
  effect. If it seems the only route, do not build it silently: warn that it may
  be, name the structured alternatives you rejected, and follow the operator's
  decision. Parsing declared syntax, such as tool-call arguments, is not this smell.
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
  establish the legitimate requirement change before revising it. The reverse also
  holds: a test that only pins wording or structure without protecting behavior—or
  a one-time removal tombstone asserting a deleted name stays absent—is a fossil
  too ([clean-code](../clean-code/SKILL.md#tests-and-feedback)); remove obsolete
  fossils with the owner's agreement instead of carrying retired names forward.
  Never weaken assertions, quarantine tests or change expectations merely to
  manufacture green.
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
batches, flow and validation sequencing. [task](../task/SKILL.md#material-scope-changes-require-operator-approval)
and task/repository policy own scope approval, execution and safety gates.
Use those rules rather than create another workflow. This guide authorizes no
runtime veto, check removal, policy change or failed-guardrail bypass.
