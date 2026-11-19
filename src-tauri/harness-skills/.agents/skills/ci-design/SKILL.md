---
name: ci-design
description: >
  Budget-first, risk-selected CI design and job catalogue. TRIGGER when establishing
  or materially changing CI, including Optimize CI work and new-epic CI design.
  Ordinary execution uses the established repository recipe, not a full design
  reread or a new targets questionnaire on every run.
---

# ci-design — useful confidence within repository targets

Start with repository risk and the operator's recorded targets, not a compulsory
catalogue. Minimum viable CI is one completion verdict, cheap static checks and
relevant tests. Add a layer only for a named risk; a small repository need not
copy a mature product's pipeline or special hardening.

## Establish the budget before the topology

Use the selected repository/base's targets in the epic's repository catalog.
[rh-epic](../rh-epic/SKILL.md#repository-catalog-ci-targets) owns their numbered-grid
convention and schema, separate from saved CI admission setup. Detailed measurements
and status live in the grid's linked evidence, not catalog prose. If absent, ask the operator
and record the answer there; never invent defaults or borrow another repository's.

Design the push tier around its time-to-verdict targets per change profile and
runner-minute cost target. Respect the chosen measure, percentile and observation
window; there is no universal numeric budget. If necessary work does not fit,
parallelise it, make it cheaper or deliberately move it to scheduled/post-merge
validation with the affected-risk rationale. Never silently drop it or move it
solely to improve reported numbers; preserve required delivery gates.

## Measure the complete feedback loop honestly

Define a complete run: wall-clock from run creation through the required completion
verdict, on the first attempt. Include queue, checkout/setup/build and critical
path; keep failures and retry/rerun cost visible rather than selecting only green
or fastest runs. Separate change profiles and state unavailable data and exclusions.
Wall-clock feedback and summed runner-minutes are different measures.

Compare like workloads: source, selection, local versus hosted, warm versus cold
cache, hardware and environment. State confounders and regressions, not invented
precision or savings. Optimize CI's honest-measurement guidance applies to each
bounded investment; a partial local timing does not establish hosted improvement.

## Fail early and parallelise the measured bottleneck

Put likely cheap failures in the first minutes: a late failure followed by another
push can cost more than one complete run. No universal failure-time target applies.
Measure the critical path before splitting it. Prefer in-job workers before new
VMs repeating checkout/setup; balance shards with measured timings, always enroll
new test files and stop when setup overhead exceeds the gain. More shards may
reduce wall time while increasing runner-minutes and contention.

Require a status coordinator for parallel work: cancelled, skipped or missing
shards must not look green. Every concrete matrix member counts, not just a matrix
job label. Keep one stable, always-run required completion check. N/A is not passed;
unknown paths stay conservative, and ambiguous/missing/cancelled evidence cannot
become success. These are verdict principles, not a prescribed implementation.

## Risk-selected job catalogue

Choose only applicable layers. The limits matter as much as each positive result.

| Layer | What it proves / does not prove | When to add it |
| --- | --- | --- |
| Change routing/classification | Selects applicable work for known inputs; not correctness or safe exclusion of unknown paths. | Distinct change profiles justify avoiding unrelated work; executable owners cover mixed, renamed and deleted inputs. |
| Stable completion verdict | All applicable required work completed successfully; not evidence from skipped, absent or ambiguous jobs. | From the smallest pipeline; keep its identity stable for required-check consumers. |
| Cheap static checks | Format, lint, types and build catch structural mistakes; not runtime behavior. Dead-code/unused-dependency ratchets and architecture guardrails protect selected ongoing invariants. | Add checks for actual language/build/boundary risks, not every available tool. |
| Input-gated small repository contracts | Fast fixtures prove a bounded routing/schema/resource contract; not whole-system integration. | A cheap executable contract protects a high-impact seam with an explicit input owner. |
| Unit/integration tests and shards | Exercise selected behavior and interactions; not untested platforms, deployment or every production condition. | Cover real regression risks; shard only measured bottlenecks with complete enrollment and coordination. |
| Expensive/platform-specific validation | Proves the selected real platform or broad scenario; not every push's required confidence. | Risk permits scheduled validation behind a cheap change gate that skips only on positive proof; unknown impact runs conservatively. |
| Security and supply chain | Dependency audit, secrets checks and static analysis detect selected exposures; not a security guarantee. Pin actions/tools, use least privilege and protect fork/PR trust boundaries. | Select controls from the threat model; never expose secrets or privileged execution to untrusted contributions. |
| Release pipeline | Build once, sign/verify and preserve provenance/identity through promotion; not permission to release or deploy. | Distributing artifacts requires traceability and repository-approved verification. |
| End-to-end tests | Exercise critical user journeys across real boundaries; not all states or failures. | Integration risk cannot be proved cheaply at a lower level. |
| Migration checks | Exercise compatibility and data transition/rollback assumptions; not safety for every production dataset. | A schema/data transition creates irreversible or mixed-version risk. |
| Container scanning | Detects known image/package exposure; not safe runtime configuration or absence of vulnerabilities. | Container artifacts are actually shipped. |
| Post-deploy smoke | Observes selected deployed behavior; not exhaustive regression coverage or rollout authority. | An approved deployment needs rapid detection and a recovery owner. |
| Performance budgets | Detect measured workload regressions against chosen limits; not universal performance or CI-speed targets. | A user/resource-sensitive path has a representative workload and explicit target. |

## Cost levers without confidence loss

- Route by changed inputs with conservative unknown/shared-impact behavior.
- Cancel superseded branch runs, never main runs; choose post-merge rerun policy
  deliberately rather than silently discarding independent integration evidence.
- Key caches by lockfile and isolate by OS/matrix/toolchain as appropriate. Cache
  hits never replace validation; unsafe or stale reuse is not an optimisation.
- Give jobs explicit timeouts and diagnose slow stages instead of retrying forever.

GitHub Actions illustration (not a provider requirement): an always-run verdict
job can inspect each applicable matrix result; branch-scoped concurrency can
cancel obsolete feature runs while preserving main. A generic green aggregate
that ignores skipped/missing members is not that verdict.

## Improve through bounded investments

The recorded targets are read by Optimize CI tasks, which compare honest measurements
with them when the operator runs one. A gap is a proposed improvement through normal
intake, never an inline workflow change or an auto-created/auto-started task.
Select one useful, reversible investment; better attribution or a justified no-task
outcome may be more valuable than speculative speed work.

Avoid retry-until-green, aggregate green masking skips, prose whitelists instead of
executable owners, universal budgets, and copying unnecessary repository-special
hardening. Never delete failing tests or weaken checks solely to hit a number.
Explained removal/replacement of obsolete low-value tests can be valid scoped work
with affected-risk disposition and preserved justified regression confidence;
it is not permission to hide failures or lower confidence merely for speed.

## Responsibility boundaries

- [delivery-engineering](../delivery-engineering/SKILL.md#early-smoke-and-stable-head-validation)
  owns validation sequence and capacity-bottleneck judgment.
- [smoke-testing](../smoke-testing/SKILL.md) owns smoke design.
- [rh-task](../rh-task/SKILL.md#unified-run-contract) owns waiting, merge and failure
  handling; [rh-gh-git](../rh-gh-git/SKILL.md) owns commands.
- The epic's repository catalog owns saved CI setup and targets; repository docs
  own exact commands. This advisory guide adds no budget gate or execution authority.
