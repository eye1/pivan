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

Use this guide to design proportionate smoke coverage; repository recipes still own the exact commands. Ordinary runs use the existing recipe; a missing recipe or a changed strategy brings you here first. For non-software epics, mark irrelevant testing concerns N/A instead of inventing software work.

## Feedback timing

Smoke the actual changed behavior early, right after cheap checks and the build it needs, and repeat it after each fix; the full sequence is owned by [delivery-engineering](../delivery-engineering/SKILL.md#early-smoke-and-stable-head-validation). A launcher or fixture failure is diagnosed in its own layer: it neither invalidates unrelated valid evidence nor counts as smoke passing.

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

Presentation is also not consent to drive the operator's shared session: moving the
real pointer, clicking or typing through system-wide input, or activating windows over
their work. Prefer routes that leave their input alone: events posted to the target
process, Accessibility actions, a supported test bridge, an isolated session or a step
the operator performs. Take over shared input only with the operator's advance
agreement for that scenario, after saying what will be controlled and for about how
long. If focus moves away, stop and report; never reactivate the target repeatedly.

## Isolate fixtures and bind artifact identity

Default to deterministic synthetic fixtures for routine smoke and regression checks.
Use live data or real services when the risk calls for them, such as a service sync,
an import or a bug that appears only on real data. Synthetic fixtures do not replace
[verification of the reported case](../task/task-execution.md#diagnosis-and-bounded-necessary-repair).
Do not publish live data or copy credentials into source or artifacts. Get approval
before destructive writes. Existing access and safety limits apply.
To seed UI alone, use supported nonpublishing fixtures instead of copying live data
or credentials or starting real workers or services.

Isolate the profile, workspace, process, environment, storage and ports. Verify the
selected workspace/profile and owned process, not merely a label or port. Git ancestor
discovery and persisted selections can escape a superficially isolated directory.
A disposable profile is routing/state isolation, not a security sandbox.

Before reusing an artifact, inspect source/revision and dirty, untracked and deleted
inputs, relevant dependencies/configuration/toolchain/build mode and expected resource
inventory through existing tooling. Existence or an old successful smoke is not proof
for a new head. Missing, corrupt or uncertain identity requires rebuilding or refusing
reuse; never relabel an old pass. Isolate mutable build/test state. Follow current
resource placement/ownership and preserve valuable failure/recovery state; this guide
grants no process kill, cleanup, install or historical migration authority.

## Assert behavior, inspect evidence, report limits

Check readiness (server up, frontend loaded, right build and instance) separately from
the behavior you are actually testing. Each capture method proves only its own layer:
a DOM screenshot does not prove the native window, trusted input or live frames.
A success code, image path or hash is not inspection. When you rely on a screenshot,
open and look at it, then explain the visible state, the changed and adjacent
behavior, and why it passes or fails.

Record in ordinary task/PR evidence, without a new report ceremony:

- Exact scenario, expected invariant and actual assertions/results.
- Tested source/artifact identity, configuration/mode, fixture and owned instance.
- Capture method, success/failure, relevant reference and actual inspection/analysis
  when applicable; otherwise justified N/A with stronger nonvisual evidence.
- Original failures, unavailable observations and the precise untested boundary.

Source code, a development app, a packaged build and the installed app are different
things to observe; passing in one does not prove the others. Showing that an
instruction is present does not prove a model will follow it. Closing a task does not
change failed evidence.

### Recording screenshot evidence

Save automatic screenshots in task scratch `evidence/screenshots/` (resolve with
`pivan-harness task-scratch path <task> --category evidence --create`), never as tracked
Git assets or uploads. After inspecting the image, record it:

```bash
pivan-harness smoke-evidence --source-worktree "$PIVAN_SOURCE_WORKTREE" --task <TNNNN> \
  --task-path "$PIVAN_TASK_PATH" --label "<scenario>" --screenshot <absolute-path> \
  --analysis "<what you actually saw and why it passes or fails>"
```

Copy its `Local smoke evidence: {...}` line into task state. Images are local and temporary;
the text record is the durable evidence. Old GitHub-hosted screenshot links stay as they are.

## Diagnose without changing the claim

Preserve the original command/scenario, tested inputs, logs and relevant inspected
image/DOM evidence. Isolate the failing layer, form a bounded safe hypothesis and
collect useful diagnostics through the supported focused path. Readiness, fixture,
identity, rendering, input, service and permission failures need distinct diagnoses.
Re-exercise the original invariant after a task-authorized repair; retain the failure.

Never retry blindly, weaken assertions or expectations, skip or quarantine to pass,
bypass credentials, protections or permissions, or claim success you did not observe.
Repair and retry authority, escalation and accepted fallbacks come from task policy
and the recipe. A failed required smoke stays a delivery gate; accepting a task as
Done does not turn it into passing evidence or grant merge, start or deploy.
