---
name: smoke-testing
description: >
  Reusable risk-selected smoke-testing design and evidence judgment. TRIGGER
  before a new epic establishes its validation/smoke approach, or when smoke
  coverage, tooling or strategy is established or materially adjusted, including
  engineering intake in an existing epic. Ordinary execution uses the established
  applicable repository/task recipe; missing recipe or changed strategy triggers
  this design guidance, not a full-design reread for every run.
---

# smoke-testing — prove the changed behavior, name the boundary

Use this guide to design proportionate smoke coverage, not to replace repository
recipes or create a new workflow. Read it before establishing a new epic's
validation/smoke approach or establishing/materially adjusting smoke coverage,
tooling or strategy. Ordinary execution reads/uses the established applicable
repository/task recipe; when that recipe is missing, establish the approach here
before executing. For non-software epics, explicitly mark irrelevant testing
concerns not applicable rather than inventing software work.

Applicable usable unchanged guidance can be reused under the runtime/AGENTS rule.
Read missing, truncated, summary-only, changed or freshness-uncertain guidance before
acting. Use advertised built-in paths and selected-workspace registry/ordered
matching plugins; availability is not a read. This does not replace fresh task/spec/
trace, controls, gates, Stop/Pause, ownership or required sweeps. No read ledger or
per-run hash/stat preflight is needed.

## Feedback timing

Exercise risk-selected actual behavior early, after cheap affected checks and necessary build, and iterate affected checks/smoke after bounded corrections rather than waiting for a full suite. [Delivery-engineering](../delivery-engineering/SKILL.md#early-smoke-and-stable-head-validation) owns the preferred stable-head final-validation sequence and legitimate early-hosted/artifact exceptions. This does not waive native/platform/artifact proof, current-head required checks or saved gates; same-code launcher refusal is not blanket invalidation of unrelated evidence or satisfied smoke.

## Select scenarios and evidence by risk

Start with the changed invariants, likely failure modes and adjacent consumers.
Choose a small representative success case plus relevant failure, cancellation,
state-restoration or boundary cases. Ask what observable outcome would distinguish
correct behavior from a healthy process that did nothing. Select the cheapest
suitable evidence level, and name what would require stronger evidence:

| Evidence                                | Establishes                                                            | Does not establish by itself                                   |
| --------------------------------------- | ---------------------------------------------------------------------- | -------------------------------------------------------------- |
| Unit/mock/contract checks               | Logic under the controlled model and assertions                        | Real application wiring, rendering, input or services          |
| Synthetic interaction in the actual app | Exercised app owners and resulting state/DOM behavior with the fixture | Trusted OS input, native presentation or a real service        |
| Rendered/native UI observations         | The particular captured/rendered or native behavior actually observed  | Other capture layers, focus, advancing frames or trusted input |
| Trusted native input                    | The exercised OS input path and its observed result                    | Unexercised permissions, services or all user interactions     |
| Real-service integration                | The particular authenticated service path and assertions               | Other environments, credentials or production readiness        |

These are distinct proof levels, not a universal ladder to climb. Require native,
visual or real-service checks only when the changed risk or applicable policy needs
them. Docs/nonvisual changes may use justified screenshot N/A plus stronger textual
checks such as rendered instructions, resource selection, links or command results.
Do not call an inapplicable check passed.

## Choose quiet versus presented execution deliberately

Prefer quiet/background execution when the scenario does not need native visibility,
focus or live rendering. Static DOM, geometry and capture success cannot prove an
on-screen/focused window or advancing frame clocks. A hidden WebView can acknowledge
commands and produce a PNG while animation/follow callbacks never run. For scheduled
behavior, assert actual frame-dependent outcomes rather than substituting forced
layout, synthetic offsets or a mocked clock.

Use the repository-supported presented mode only when the scenario needs it and
current authority permits it. Presentation may interrupt the operator; it is not
proof of behavior or permission to change native capabilities, TCC, Accessibility,
Screen Recording or other permissions, restart the operator app, or bypass a refusal.
Unsupported visibility/frame telemetry stays unavailable, never inferred from health.
Exact launch, capture and recovery commands belong in the applicable recipe.

## Isolate fixtures and bind artifact identity

Use deterministic synthetic data and isolated profile, workspace, process,
environment, storage and ports. Verify the selected workspace/profile and owned
process, not merely a label or port. Git ancestor discovery and persisted selections
can escape a superficially isolated directory. A disposable profile is routing/state
isolation, not a security sandbox. Do not copy live credentials/data or start real
workers/services merely to seed UI; use supported nonpublishing fixtures instead.

Before reusing an artifact, inspect source/revision and dirty, untracked and deleted
inputs, relevant dependencies/configuration/toolchain/build mode and expected resource
inventory through existing tooling. Existence or an old successful smoke is not proof
for a new head. Missing, corrupt or uncertain identity requires rebuilding or refusing
reuse; never relabel an old pass. Isolate mutable build/test state. Follow current
resource placement/ownership and preserve valuable failure/recovery state; this guide
grants no process kill, cleanup, install or historical migration authority.

## Assert behavior, inspect evidence, report limits

Separate transport readiness, frontend readiness and source/artifact/instance identity
from the scenario's actual behavior assertions. Capture technology establishes only
its documented observable layer: DOM rasterization is not compositor/native-window,
trusted-input or live-frame proof. A success code, image path or hash is not inspection.
When relying on visual evidence, read/inspect the actual relevant image and explain
the visible state, changed and adjacent behavior, and why it passes or fails.

Record in ordinary task/PR evidence, without a new report ceremony:

- Exact scenario, expected invariant and actual assertions/results.
- Tested source/artifact identity, configuration/mode, fixture and owned instance.
- Capture method, success/failure, relevant reference and actual inspection/analysis
  when applicable; otherwise justified N/A with stronger nonvisual evidence.
- Original failures, unavailable observations and the precise untested boundary.

Source, materialized resources, development app, packaged artifact and installed app
are different observations. Instruction availability/rendering proves neither future
model compliance nor installed adoption. Completion does not change adverse facts.

### Recording screenshot evidence

Save automatic screenshots in task scratch `evidence/screenshots/` (resolve with
`pivan-harness task-scratch path <task> --category evidence --create`), never as tracked
Git assets or uploads. After inspecting the image, record it:

```bash
pivan-harness pr-smoke-assets --source-worktree "$PIVAN_SOURCE_WORKTREE" --task <TNNNN> \
  --task-path "$PIVAN_TASK_PATH" --label "<scenario>" --screenshot <absolute-path> \
  --analysis "<what you actually saw and why it passes or fails>"
```

Copy its `Local smoke evidence: {...}` line into task state and the PR text
(`gh pr edit --body-file` or `gh pr comment --body-file`). Images are local and temporary;
the text record is the durable evidence. Old GitHub-hosted screenshot links stay as they are.

## Diagnose without changing the claim

Preserve the original command/scenario, tested inputs, logs and relevant inspected
image/DOM evidence. Isolate the failing layer, form a bounded safe hypothesis and
collect useful diagnostics through the supported focused path. Readiness, fixture,
identity, rendering, input, service and permission failures need distinct diagnoses.
Re-exercise the original invariant after a task-authorized repair; retain the failure.

No blind retry loops, weakening assertions/expectations, skipping/quarantining merely
to pass, credential/protection/permission bypass or invented success. Defer exact
repair/retry authority, escalation and accepted-fallback gates to current task policy
and recipe. A failed required smoke remains a delivery gate; an accepted lifecycle
judgment does not turn it into passing evidence or grant merge/start/deploy authority.
