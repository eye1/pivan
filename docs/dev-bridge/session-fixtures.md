# Dev bridge — Session and Cockpit fixtures

← [Dev bridge runbook](../dev-bridge.md)

Read this page when a task needs deterministic session content without a provider. Each fixture is an option of the [disposable launcher](../dev-bridge.md#disposable-development-smoke-recommended-for-task-fixtures); its fixture, isolation, readiness, stop and capture rules apply unchanged, and so does the [evidence contract](../dev-bridge.md#smoke-evidence-contract).

<a id="text-stream-measurement-smoke-t1626"></a>

## Text-stream measurement smoke

Use `--source-harness --rpc-fixture pi-measurement` with fixture AGENTS.md exactly
`# Disposable Pi error smoke workspace\n` and the fixture's own Git/origin (fixture
root is `workspace.parent`). The driver emits raw JSONL through the real native and
frontend paths, not injected measurements or provider requests. Gates are files named
`release-measurement-<gate>`; gate delays are controlled receipt evidence, not
provider timing. Never insert sleeps or minimums to make rates look better.

| Send                                                 | Gates (in order)                                                                                                                                      | Expect                                                                                                                                                                                                                                                                                                                                                                         |
| ---------------------------------------------------- | ----------------------------------------------------------------------------------------------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------ |
| `measurement-text`                                   | `text-first`, `text-end`                                                                                                                              | Active timing before First, numeric Live after the delta, retained text facts after close; no Last and no empty measurements group. Live is text-only; Indicators Output uses text plus arguments from matched receipt intervals.                                                                                                                                              |
| `measurement-short` (fresh session)                  | none                                                                                                                                                  | Same-burst start/delta/end: a single burst is always unavailable, regardless of end delay.                                                                                                                                                                                                                                                                                     |
| `measurement-interrupt`, then Stop                   | optionally `interrupt-second` first                                                                                                                   | The unfinished block never replaces completed text facts or adds a successful text rate; reliable cancelled output does count toward Output.                                                                                                                                                                                                                                   |
| `measurement-output`                                 | `output-first`, `output-text`, `output-text-end`, `output-thinking`, `output-arguments`, `output-arguments-end`, `output-second`, `output-second-end` | Unequal text/argument intervals, sparse thinking, one unmeasurable block; end gates show excluded tail time; unrelated provider usage and repeated finals add nothing. Recompute Output from the DEV-only `data-output-tokens`/`data-output-receipt-ms`/`data-output-sampled-at` on `.cockpit-call-statistics` (absent in production); the pair stays stable between receipts. |
| `measurement-recovery`                               | `recovery-decrease` (Output unavailable), `recovery-next`, `recovery-arguments`, `recovery-end`, `recovery-text`, `recovery-text-end`                 | A new bounded partial epoch on the same connection; the synthetic token estimate drops from three (`establis`) to one (`establish`). Never count the discarded span.                                                                                                                                                                                                           |
| `measurement-claude-incremental`                     | `claude-first`, `claude-second`, `claude-end`, `claude-tool`                                                                                          | Text-only Live/First, a real stream interval, confirmed tool precedence. **Without upstream source facts, Output stays `—`** (`rateBasis: generationUnavailable`).                                                                                                                                                                                                             |
| `measurement-claude-burst` (fresh session)           | none                                                                                                                                                  | One stdout write: Calls increments, Output stays `—`, no decode pair; a sub-two-second stream has no legend row.                                                                                                                                                                                                                                                               |
| `measurement-claude-unknown`                         | `claude-first`, `claude-second`, `claude-end`                                                                                                         | Provider identity omitted: `rateBasis: unknown`, Output unavailable, no guess from the model label.                                                                                                                                                                                                                                                                            |
| `measurement-zero`                                   | `zero-second`                                                                                                                                         | Non-Claude `a` then `b` (one token each): known `0 tok/s`, distinct from unavailability.                                                                                                                                                                                                                                                                                       |
| `measurement-claude-source-replay` / `-source-batch` | none                                                                                                                                                  | Replays (or batches) synthetic/sanitized `workspace.parent/upstream-observations.jsonl` records (`nativeReceivedMs`, `event`); native source pairs and Output must match independently computed sums in both modes. Never copy operator sessions or credentials.                                                                                                               |

**Queued-message smoke.** The same fixture models Pi's input queue. Send `queue-run` for a long turn (streamed text, one running tool) that waits for `release-queue-run` in the fixture root or an abort. While it runs, a prompt with `streamingBehavior` is answered `queued`, `clear_queue` returns and empties the queue, and release delivers steering before the next reply and follow-ups once the run would stop. Drive keys with the bridge's [`press-enter-selector`](helpers-and-recipes.md#synthetic-enter-smoke) and `press-escape-selector`, and check `requests.jsonl` for `streamingBehavior`, `clear_queue` and `abort` order. Remove the gate file between scenarios.

Read native and accepted Redux numeric facts, inspect normal and constrained-width
Session/Indicators captures (including activity Model wait), and record source and
receipt identity plus limits. No live app data, provider calls or installed-app
effects; real Haiku evidence is collected separately through the real producer path.

## Plain session launch focus

With the `pi-measurement` fixture above, create `hold-session-name` beside the
fixture workspace before starting a plain session. Wait for its `set_session_name`
request in `requests.jsonl`, select another AI Sessions tab, then move the hold
file aside. The fixture refuses the name after eight seconds if not released.
Use the Redux registration log to verify that the live session did not change,
and assert both the selected tab and the Cockpit title in the app. Repeat without
switching tabs to verify normal landing. A synthetic Enter keydown followed by
`click-selector` exercises the Sidebar row's normal selection guard.

## Wake and connectivity recovery

Use the same exact-marker `--source-harness --rpc-fixture pi-measurement` disposable
launch as above. The driver replaces only raw Pi JSONL, with no provider calls.
`connection-recovery` emits a timestamped transient assistant failure and settlement,
then duplicate wake hints. The debug-only, marker-validated adapter posts the actual
in-process `NSWorkspaceDidWakeNotification`; it never sleeps the host. The real
native owner must send exactly one automatic continuation, which the fixture accepts
and completes. Inspect Session status and retained original error, and count
`Automatic connection recovery:` prompts per fixture session in
`workspace.parent/requests.jsonl`; history path and fixture PID must stay unchanged.

`connection-offline` adds unavailable-at-wake then a delayed restoration hint. Assert
Waiting, then actual continuation, including while another session tab is active.
Creating `workspace.parent/connection-auto-fail` makes the one automatic attempt
fail transiently too; assert manual fallback and no second continuation, then remove
only that fixture-owned marker when switching scenarios.
`connection-healthy`, `connection-stopped` and `connection-question` exercise adjacent
successful, aborted and question-wait exclusions: no automatic prompt. Task authority,
Stop/Pause/gates, uncertain transport and races additionally use connected native
regressions through the same admission/write owner. Keep simulated availability and
provider facts distinct from native notification wiring, actual OS wake and real
provider behavior. Capture and inspect the changed/adjacent Session rendering using
the common evidence recipe.

## Kanban auto-continue

Run `scripts/smoke_simple_kanban.py --auto-continue` with a fresh disposable
instance and the usual scratch and port arguments (`--help` lists them). It saves
cap 1 through App Settings and seeds a synthetic escalation model in the isolated
profile because the fake Pi process is not a bundled model catalog. It then uses
real Kanban Start and native settlement to verify two same-session inputs, the
retained escalation model, an idle stop notice and no input after a recorded
operator wait. Inspect the Settings and Session captures. This fixture does not
exercise a real provider or catalog, and the launcher stops its owned app afterward.

<a id="saved-operator-message-indicator-smoke-t1487"></a>

## Saved operator-message indicator smoke

Use `--source-harness --rpc-fixture operator-messages` with a disposable fixture
whose `AGENTS.md` is exactly `# Disposable operator-message count smoke\n`.
The source-only driver replaces Pi, not native statistics or frontend state.
Initial stats include real fixture file/header identity and deliberately omit the
new scalar, so the native whole-file reader must supply it. Send `initial`,
`image-only`, and a serialized questionnaire answer through ordinary input:
U=1 hides the pill, U=2 shows 1, U=3 shows 2. `/compact`, `/new` and the normal
Resume picker exercise compaction, isolation and reopen without provider calls.
The image-only payload is synthetic classification evidence, not image decoding
or provider behavior. Inspect captures and unchanged saved bytes around read-only
refreshes; stop only the owned supervisor. No live task or operator data is needed.
For file-row identity smoke, `file-reads` emits and persists three distinct raw read
calls: relative and absolute spellings of `docs/read rows.md` (3000 bytes each),
plus `other/read rows.md` (6000 bytes). Assert one 2-read/6000-byte aggregate and
one distinct 1-read/6000-byte row, then reopen to verify saved/live consistency.
For inferred Bash reads, `bash-reads` writes a demo skill and two source files,
then replays one exact `read` of `src/alpha.ts` and one Bash chain whose live and
saved results carry estimated `pivanInferredReads` sized from those files. Assert
Inferred rows for the skill and both sources beside the unchanged exact row and
total, live and after reopen. The real Bash delegate is covered separately by
`npm run smoke:tool-log-origin`.

## Indicators widget evidence fixture

**`pi-fidelity` widget evidence.** The `widget-evidence` scenario persists twelve file reads, twelve distinct-generation context reads, twelve large non-read results and twelve failed calls with synthetic timing. Click each Indicators wrench and inspect its destination prompt and source-file pointers. `widget-evidence-live` keeps the session active for click-time checks before history refresh. The fixture runs no tools, publishes nothing and contacts no provider. Resume the source to exercise physical-line history, and a destination to check source-task inference isolation.

**`pi-fidelity` inline diffs.** `inline-diffs` runs an `edit`, a `write` over an existing file and a `write` that creates a file, against fixture files in the workspace root, with real tool-result diff shapes. The Session feed shows each diff inline, live and after Resume; the created file renders the code preview rather than a diff.

**`pi-fidelity` tool links.** `tool-links` runs six real Bash calls under `/bin/bash` in the fixture workspace (scratch logs, a heredoc and `$(…)`, a group redirect, a `.json` and `.png`, a missing log and a `mktemp` result) and reports the recorded origin as the Pi extension does: origin-only while running, then on the final result. The last call waits for `release-tool-links` in the fixture root, so the running state can be inspected. Use it to check link rendering and clicks in Session and Debug; it contacts no provider.

## Workspace source availability

With `--source-harness --rpc-fixture pi-fidelity`, send `source-availability` in a
new session. The fixture runs the fixed `echo "$PIVAN_SOURCE_AVAILABLE"` in Bash
under the session’s inherited environment and reports 0, 1 or unavailable. Assert
0 by default, turn the workspace setting on and assert 1 in a fresh session and 0
in the still-open original. Turn it off again and check another fresh session.
Inspect Settings captures. This checks native launch and Bash inheritance without
calling a model or changing the operator’s settings.

<a id="nonpublishing-guided-create-capture-t0202"></a>

## Nonpublishing guided Create capture

Use the explicit source-only `--rpc-fixture guided-prompt-capture` for real
compiled prompt/attachment dispatch without publication/provider execution.
[Setup, bounded private capture schema and repeatable scenario](../integration-event-sources.md#nonpublishing-guided-prompt-dispatch-smoke)
use the same [disposable launcher and owned shutdown](../dev-bridge.md#disposable-development-smoke-recommended-for-task-fixtures). Never repurpose the
publishing `task-created` fixture or temporarily instrument it for capture-only
checks. Use synthetic inputs only; captures remain local scratch, never uploads.
This fixture proves dispatch/settlement and absence of operational effects, not
creator behavior, image decoding or actual implementation autostart.
