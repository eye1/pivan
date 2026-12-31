# Dev bridge — Session and Cockpit fixtures

← [Dev bridge runbook](../dev-bridge.md)

Read this page when a task needs disposable Kanban metadata or deterministic session content without a provider. Use the [disposable launcher](../dev-bridge.md#disposable-development-smoke-recommended-for-task-fixtures); its fixture, isolation, readiness, stop and capture rules apply unchanged, and so does the [evidence contract](screenshots.md#smoke-evidence-contract).

## Open assistant and task sessions

In a disposable app with a suitable RPC fixture, click `button[aria-label="New AI Session"]`, choose the epic assistant and click `.new-pi-session-mode-actions .primary-button`. Wait for the assistant row in `.pi-sessions-sidebar-surface` before sending input.

For a fixture task, open `button[aria-label="Open Kanban board"]`, find its card, and click its `button[title="Start one AI session for this task."]`. Verify the task ID in `.kanban-start-dialog`, then click `.kanban-start-action-pair button[type="submit"]`. Wait for that task's sidebar row. The footer selectors avoid confusing these buttons with other dialog actions. These synthetic interactions do not prove a real provider ran.

## Kanban metadata for disposable fixtures

From the source checkout, copy the [schema-v1 example](kanban-fixture.example.json) next to the fixture task's `checklist.md`. Set `FIXTURE` to the absolute disposable workspace path; replace `E9999-fixture` and `T0001-comparison` with your epic and task folder names, and match the task ID and epic in the checklist. The example is passive (`scheduler: null`), so there is no session task path to set.

```bash
TASK_DIR="$FIXTURE/epics/E9999-fixture/T0001-comparison"
cp docs/dev-bridge/kanban-fixture.example.json "$TASK_DIR/kanban.json"
```

In `repositories[0]`, set `name` to the fixture repository name (the workspace directory name if the workspace itself is the repository). Set `baseBranch` and `featureBranch` to that repository's refs. Keep the required keys even when their values are empty or null; see the [Kanban schema](../../src-tauri/harness-skills/.agents/skills/task/kanban.schema.json). A record with missing required keys does not load in Cockpit.

Before launch, pass the **exact file**, not its directory (scans exclude scratch):

```bash
pivan-harness kanban-json-validate "$TASK_DIR/kanban.json"
```

Expect exit 0, `files: 1` and `failures: 0`. If an older installed harness skips the scratch file (`files: 0`), use the updated source checkout instead:

```bash
python3 tools/pivan-harness/cli.py kanban-json-validate "$TASK_DIR/kanban.json"
```

To inspect the task in Cockpit without starting a worker, use the [Sidebar AI Session recipe](#sidebar-ai-session-row-states) to register and connect just the synthetic task row, using `TASK_DIR` as its `taskPath`. Select that row in Sidebar AI Sessions and open Cockpit. Opening Cockpit alone does not select a task. After selection, write the disposable task's `.lock` (for example `touch "$TASK_DIR/.lock"`) to trigger the watcher; this does not start a worker. Before asserting task files, wait for the intended artifact tab and verify its fixture content has loaded.

## Text-stream measurement smoke

Use `--source-harness --rpc-fixture pi-measurement` with fixture AGENTS.md exactly
`# Disposable Pi error smoke workspace\n` and the fixture's own Git/origin (fixture
root is `workspace.parent`). The driver emits raw JSONL through the real native and
frontend paths, not injected measurements or provider requests. Gates are files named
`release-measurement-<gate>`; gate delays are controlled receipt evidence, not
provider timing.

For an offline model picker, link `<run-dir>/core` to the checkout’s bundled Pi `dist/core` and seed `<run-dir>/home/.pi/agent/models.json` with synthetic models and a dummy key.

| Send                               | Gates (in order)                    | Expect                                                                                                                                 |
| ---------------------------------- | ----------------------------------- | -------------------------------------------------------------------------------------------------------------------------------------- |
| `measurement`                      | `wait`, `stream`, `tools`, `retry`  | Wait before output, First freezes, Executing during the confirmed tool, then the classified retry label. Calls update across attempts. |
| `measurement-text`                 | `text-first`, `text-end`            | Wait grows before text; First freezes after the first delta. Later thinking and arguments do not reset First.                          |
| `measurement-short`                | none                                | A short start/delta/end burst counts as one call, with no pending status signal after settlement.                                      |
| `measurement-interrupt`, then Stop | optionally `interrupt-second` first | Cancellation clears active labels and does not record a completed call.                                                                |

**Queued-message smoke.** The same fixture models Pi's input queue. Send `queue-run` for a long turn (streamed text, one running tool) that waits for `release-queue-run` in the fixture root or an abort. While it runs, a prompt with `streamingBehavior` is answered `queued`, `clear_queue` returns and empties the queue, and release delivers steering before the next reply and follow-ups once the run would stop. Drive keys with the bridge's [`press-enter-selector`](helpers-and-recipes.md#synthetic-enter-smoke) and `press-escape-selector`, and check `requests.jsonl` for `streamingBehavior`, `clear_queue` and `abort` order. Remove the gate file between scenarios.

**Session Tree and fork smoke.** The same fixture answers `get_fork_messages` from its own session history: each persisted user message becomes one tree entry. Send a prompt, wait until it settles, then send `/fork`: the Session Tree opens with that message. Selecting it opens the fork confirmation for task-linked or guided Create sessions; ordinary sessions fork without that confirmation. The fixture is read-only. It refuses `fork` with `Read-only tree fixture cannot fork` and creates no branch, so smoke covers the picker and confirmation only; fork outcomes need tests or real Pi.

Read native and accepted Redux numeric facts, inspect normal and constrained-width
Session/Indicators captures (including the Model work timing), and record source and
receipt identity plus limits. No live app data, provider calls or installed-app effects.

**Quick replies smoke.** In the same fixture, `quick-reply-single` emits one
**Docker is running** button without starting Docker. `quick-replies` emits a
decision with four buttons; `quick-replies-backlog` adds enough output below a
fresh decision for **Open question** to appear on scrollback. Resize the owned
window with `set-window-bounds` and check wrapping. Leave an unsent draft, jump to
the first button, and press it. `requests.jsonl` should show only the selected label, with
no attachments; the draft stays and the prior buttons are disabled. `Use different
wording` is a supported typed answer and also retires the buttons. This fixture
exercises the native RPC path without a provider.

**Answered-in-words smoke.** In the same fixture, `questionnaire-backlog` asks a
two-question form and adds output below it, so **Open question** appears once you
scroll to the bottom. Its jump outlines the form. `Use different wording` is an
unrelated message and leaves the line; `yes to all` gets a reply carrying the
[answered mark](../session-interaction.md#forms-answered-in-words), so the line
goes and the form reads **Answered in chat**, also after Resume.

## Plain session launch focus

With the `pi-measurement` fixture above, create `hold-session-name` beside the
fixture workspace before starting a plain session. Wait for its `set_session_name`
request in `requests.jsonl`, select another AI Sessions tab, then move the hold
file aside. The fixture refuses the name after eight seconds if not released.
Use the Redux registration log to verify that the live session did not change,
and assert both the selected tab and the Cockpit title in the app. Repeat without
switching tabs to verify normal landing. A synthetic Enter keydown followed by
`click-selector` exercises the Sidebar row's normal selection guard.

## Sidebar AI Session row states

Use this to capture how Sidebar AI Session rows render: type, status, progress
fill, pin and title. The [demo mode](demo-mode.md) base mock already recovers running and idle task
rows, a Create row and an Epic assistant row; use it when those are enough. For
connecting, disconnected or long-title rows, or a task row tied to your own
fixture checklist, seed the rows in a normal disposable launch with `dispatch`.
This is setup, not a user-intent path: it checks presentation only, not launch,
recovery or a real Pi process.

For a task row with a progress fill, add one epic and one task to the fixture
before `start`: `epics/E0001-fixture/epic.md` and the task folder
`T0001-progress-task/` with `checklist.md`, `plan.md` and `trace.md`. The scanner
finds epics and tasks from folder names and does not need `INDEX.md`. The fill
counts only checkboxes under a `## Phases` heading in `checklist.md`; without that
heading the fill is 0%. With 2 of 4 such boxes ticked, the fill is 50%. `kanban.json`
is not needed for the fill. Commit them in the fixture repository. Then register
and drive each row:

```bash
B=scripts/dev_bridge.sh; TP="$SCRATCH/fixture/epics/E0001-fixture/T0001-progress-task"
d(){ "$B" dispatch "$1"; }
reg(){ d "{\"type\":\"harness/piRpcSessionRegistered\",\"payload\":$1}"; }
reg '{"cockpitSessionId":101,"rpcSessionId":"epic-a","label":"Epic assistant · E0001 · fixture","launchIdentity":{"role":"epic","epicId":"E0001"}}'
reg '{"cockpitSessionId":102,"rpcSessionId":"chat-a","label":"Ordinary session"}'
reg "{\"cockpitSessionId\":103,\"rpcSessionId\":\"kanban-task-a\",\"label\":\"T0001 · progress-task\",\"context\":{\"taskPath\":\"$TP\",\"taskId\":\"T0001\",\"taskSlug\":\"progress-task\",\"runId\":null,\"epicId\":\"E0001\"}}"
reg '{"cockpitSessionId":104,"rpcSessionId":"guided-create-task-a","label":"Create task · new-idea · E0001"}'
reg '{"cockpitSessionId":105,"rpcSessionId":"chat-b","label":"Disconnected session"}'
reg '{"cockpitSessionId":106,"rpcSessionId":"chat-c","label":"Connecting session with a very long title that must ellipsize"}'
for s in epic-a chat-a kanban-task-a guided-create-task-a chat-b chat-c; do
  d "{\"type\":\"piRpc/sessionConnecting\",\"payload\":\"$s\"}"; done
for s in epic-a chat-a kanban-task-a guided-create-task-a chat-b; do
  d "{\"type\":\"piRpc/sessionConnected\",\"payload\":\"$s\"}"; done
for s in kanban-task-a guided-create-task-a; do d "{\"type\":\"piRpc/turnRunning\",\"payload\":\"$s\"}"; done
d '{"type":"piRpc/sessionDisconnected","payload":"chat-b"}'
for s in epic-a chat-a; do
  d "{\"type\":\"piRpc/sessionPathUpdated\",\"payload\":{\"sessionId\":\"$s\",\"sessionPath\":\"$SCRATCH/fixture/$s.jsonl\"}}"; done
```

The live row type comes from `launchIdentity`, otherwise from the ID: `kanban-task-`
IDs are task rows, `guided-create-task-` IDs are Create rows and anything else is
ordinary. A label never sets the type, and neither saves epic grouping for Resume. For Resume smoke,
seed a synthetic session transcript under the isolated launch HOME's `.pi/agent/sessions/`,
with a newline-terminated header containing `type: "session"`, its `id` and fixture
workspace `cwd`. In `.pi/agent/pivan-session-groups/`, seed a schema-v2 JSON record with
`schemaVersion: 2`, `generation`, `epicId: "E0001"`, `displayType: "epic"`, and
`identity` containing the canonical absolute `transcript` and `workspace` paths,
`headerId` and transcript `inode`. Name it with the app's identity SHA-256: hash each
of transcript path, workspace path and header ID as UTF-8 bytes preceded by its
8-byte little-endian length, then the inode as an 8-byte little-endian integer; use
the lowercase hex digest plus `.json`. The epic folder must exist. Keep all seed data
in the disposable fixture, never the live Pi store. Before role-specific Resume
assertions, verify the saved session appears under the expected epic, select that
row, and check it is selected before invoking Resume. The task row's `taskPath` must be the scanned fixture task folder,
or it shows no fill. Only epic and ordinary rows with a session path can be
pinned; the path is not opened unless you resume it. `chat-c` stays Connecting.
Wait for the rows (`wait-for-selector`), then capture `.pi-sessions-sidebar-surface`.
For order-on-leave smoke, `raw '{"type":"pointer-selector","selector":".pi-session-sidebar-list","event":"pointerover"}'`
enters the list in React. Use `pointerdown` and `pointerup` on the row or close control
before `click-selector`, then `pointerout` on the list to leave. These development-only
synthetic events do not move the OS pointer, update CSS hover or generate clicks or focus.

## Needs-you notifications smoke

In the isolated dev app, open **App Settings → AI sessions**, toggle **Needs-you notifications**,
and confirm the saved state after closing and reopening Settings. Inspect the Settings capture.
Navigation rules are covered by [the destination tests](../../src/__tests__/needsYouNavigation.rules.test.ts).
An unbundled `tauri dev` launch cannot prove native delivery, OS click dispatch,
focus changes or the installed identity's permission.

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
waiting and then one continuation, including while another session tab is active.
`connection-auto-fail` beside the workspace makes a continuation fail transiently;
it returns to waiting and cannot continue again without a fresh signal and backoff.
`connection-healthy`, `connection-stopped`, `connection-question` and `auth` check
successful, aborted, question-wait and non-connection cases: no automatic prompt.

For lookup-only recovery, set `workspace.parent/connection-provider` to `claude-code`
or `openai` before opening each new session and send `connection-lookup`. The model
reports `process://claude-code` (selecting `api.anthropic.com`) or a base URL with
host `openai.t2087.invalid`. The debug-only resolver fixture intercepts both lookups,
initially fails and does not send a wake or path hint. Leave both hosts
unrestored for over 120 seconds and confirm no automatic prompts. To restore one,
create `workspace.parent/lookup-restored-<host>` and wait for its next scheduled
lookup. Inspect `Resuming…` before creating `workspace.parent/connection-release-<provider>`
to allow normal completion. Each continuation must match the original fixture PID
and history; the other session waits until its own host is restored. Inspect one
original error in Session, retry details under Debug, and the visible `auth` control.

For a task worker that is delivering, give the fixture a task with every
`hitlGates` value false and an In progress checklist, create
`workspace.parent/connection-task-run` and use **Start task** in Kanban. The driver
holds the worker's first turn. Move the card with the run's `bin/pivan-harness`
`kanban-transition <task> --phase delivery`, with `PIVAN_WORKSPACE_ROOT` set to the
fixture, then create `workspace.parent/release-connection-task-run`. The turn ends
with `WebSocket error`, `fetch failed: getaddrinfo ENOTFOUND chatgpt.com` and
duplicate wake hints. Expect one automatic prompt with the same PID and history,
and the card still in Review/PR / `Delivering`.

For a session woken by a Pivan message, run that task worker first, then in a new
plain session send `connection-watch <task path relative to the workspace>`: it
attaches to the epic and watches the task through the real helper. Create
`workspace.parent/connection-delivery` and send the worker `connection-healthy`.
The session event wakes the assistant, the first delivery after the marker drops
the connection, and exactly one automatic prompt follows. The continued reply appears
only inside the folded session-event row; expand it before checking the reply. To wake
the worker instead, create the marker again and send the assistant `connection-tell <task>`.

Task authority, uncertain transport and races also use the connected native tests.
Keep simulated lookup/path/provider facts distinct from actual DNS, OS wake and
live providers. Capture and inspect using the common evidence recipe.

## Cockpit reply Copy smoke

Use a [disposable launcher](disposable-launcher.md) workspace named `reply-copy-fixture` with the launcher receipt and About information matched. Seed a synthetic task session using the [Sidebar AI Session recipe](#sidebar-ai-session-row-states); do not start a Pi worker. Load a completed text reply with `piRpc/activityLoaded`, using the same `sessionId` as the registered row. For example, the `entries` array can contain:

````json
[{ "type": "text", "delta": "**Fixture**\n\n```sh\n  echo 'a'\n```\n", "ts": 1 }]
````

Open the fixture's Session or Debug tab and wait for the intended Copy button. Send `reply-copy-smoke` via `scripts/dev_bridge.sh raw`, using the verified `expectedInstance` and absolute `expectedWorkspace` from the receipt, `surface: "session"` or `"debug"`, `target: "message"` or `"code"`, and `expectedText`. For this fixture the exact message is the `delta` above, including the final newline; the exact code body is `  echo 'a'`. The optional `index` defaults to zero and counts visible buttons for that target in the chosen pane.

Success reports `synthetic: true` and `writeCount: 1`; failures don't return the captured text. Check the message and code in both tabs and verify a deliberately wrong expectation is rejected. This exercises the rendered Copy handler with intercepted `writeText`; it does not touch the system clipboard or prove native paste or trusted input.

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
calls: relative and absolute paths to the fixture's docs/read rows.md (3000 bytes each),
plus its other/read rows.md (6000 bytes). Assert one 2-read/6000-byte aggregate and
one distinct 1-read/6000-byte row, then reopen to verify saved/live consistency.
For inferred Bash reads, `bash-reads` writes three demo skills and four source files,
then replays one exact `read` of its alpha.ts file in the src directory and three
Bash calls (a chain, a pipe into `head` and a failed call) whose live and saved
results carry estimated `pivanInferredReads` sized from those files. Assert
Inferred rows for the three skills and all four sources beside the unchanged exact row and
total, live and after reopen. Name the fixture session with `/name` before reopening it so you can find it in Resume. The real Bash delegate is covered separately by
`npm run smoke:tool-log-origin`.

## Indicators widget evidence fixture

**`pi-fidelity` widget evidence.** The `widget-evidence` scenario persists twelve file reads, twelve distinct-generation context reads, twelve large results other than reads, and twelve failed calls with synthetic timing. `widget-evidence-live` keeps the session active so the lists can be checked before history refresh. Resume the session to check that recorded rows still appear and their tool calls open in AI Trace. The fixture runs no tools, publishes nothing and contacts no provider.

<a id="quiet-context-chart-sample"></a>

**Quiet Context chart sample.** The context reader suspends while the development WebView is hidden, so in a quiet run Indicators correctly shows Context composition as unavailable, and none of the fixtures above fills it. For chart layout or rendering checks, seed one accepted sample into a synthetic session through the bridge:

```bash
b=scripts/dev_bridge.sh
"$b" dispatch '{"type":"harness/piRpcSessionRegistered","payload":{"cockpitSessionId":103,"rpcSessionId":"context-fixture","label":"Context fixture"}}'
"$b" dispatch '{"type":"piRpc/sessionConnecting","payload":"context-fixture"}'
"$b" dispatch '{"type":"piRpc/sessionConnected","payload":"context-fixture"}'
"$b" dispatch '{"type":"piRpc/sessionStatusSnapshotUpdated","payload":{"sessionId":"context-fixture","currentModel":"fixture/context","contextWindow":200000}}'
value='{"state":"known","capacity":200000,"occupied":100000,"estimate":{"partial":false,"reasons":[],"weights":{"instructions":5000,"tools":0,"conversation":3000,"toolActivity":0,"readMaterial":0,"injected":0,"summaries":0,"images":0}}}'
for gen in $(seq 1 40); do
  "$b" dispatch "{\"type\":\"piRpc/contextCompositionReceived\",\"payload\":{\"sessionId\":\"context-fixture\",\"connectionGeneration\":$gen,\"contextGeneration\":2,\"value\":$value}}"
done
```

- The reducer silently drops a sample unless the session is connected, both generations match, and `capacity` equals the session's `contextWindow`. `contextGeneration` is 2 after connecting a new session and setting its model and capacity once. `connectionGeneration` counts every connection in the running app, and the bridge cannot read it, so the loop sends each candidate value. Only the matching one is accepted. In a disposable instance that had earlier connections, the matching value was 7, so the bound must exceed the app's connection count; 40 leaves room beyond that.
- This sample renders 200K capacity, 50.0% Free, 46.0% Unattributed, 2.5% Instructions and 1.5% Conversation. To check estimator output instead, put `estimateContext` from `src/shared/contextComposition.ts` into `weights`. `src/__tests__/contextComposition.connected.test.tsx` is the authority for the payload shape.
- Select the session, open Cockpit Indicators, then wait for `50.0%` in `.cockpit-context-composition`. Without a sample the panel shows only `Unavailable`, and `.cockpit-context-capacity` is not rendered at all, so `50.0%` is the wait target that proves the sample was accepted.
- A seeded sample proves rendering only. Sampling, refresh and freshness are covered by the connected tests, or need an [explicitly authorized visible window](live-rendering.md#explicitly-authorized-visible-window) with a live session.

**`pi-fidelity` inline diffs.** `inline-diffs` runs an `edit`, a `write` over an existing file and a `write` that creates a file, against fixture files in the workspace root, with real tool-result diff shapes. The Session feed shows each diff inline, live and after Resume; the created file renders the code preview rather than a diff.

<a id="tool-log-links-and-previews"></a>

**`pi-fidelity` tool links.** With `--source-harness --rpc-fixture pi-fidelity`, send `tool-links` in a new session. It runs six real Bash calls under `/bin/bash` in the fixture workspace (scratch logs, a heredoc and `$(…)`, grouped redirects including quoted `.progress` and `.stderr` destinations, ordinary `.json` and `.png` files, a missing log and a `mktemp` result) and reports the recorded origin as the Pi extension does: origin-only while running, then on the final result. The last call waits for `release-tool-links` in the fixture root, so the running state can be inspected. Use it to check link rendering and clicks in Session and Debug, and the read-only log preview; it contacts no provider.

- Session shows the links in the feed without opening a disclosure. Select the fixture's AI session row in Sidebar AI Sessions if its feed is not showing.
- Debug hides Bash calls until its **Other tools** filter is checked; all tool filters start unchecked.
- The logs are real files under `scratch.noindex/E0001/T0001/` in the fixture workspace. For redirects, open `ci-wait.progress` and `checked-merge.stderr`, append a distinct line while each is active, and wait for it with Auto-refresh On. `ci-wait.progress.json` is the adjacent ordinary editor open. For `.log`, append to `x.log` there to check Refresh and Auto-refresh.
- Refresh and Auto-refresh do not pick up appended lines while the development WebView is hidden, so a quiet run cannot pass refresh assertions. Use an [explicitly authorized visible window](live-rendering.md#explicitly-authorized-visible-window); link and open assertions pass quietly.

## Workspace source availability

With `--source-harness --rpc-fixture pi-fidelity`, send `source-availability` in a
new session. The fixture runs the fixed `echo "$PIVAN_SOURCE_AVAILABLE"` in Bash
under the session’s inherited environment and reports 0, 1 or unavailable. Assert
0 by default, turn the workspace setting on and assert 1 in a fresh session and 0
in the still-open original. Turn it off again and check another fresh session.
Inspect Settings captures. This checks native launch and Bash inheritance without
calling a model or changing the operator’s settings.

## Nonpublishing guided Create capture

Use the explicit source-only `--rpc-fixture guided-prompt-capture` for real
compiled prompt/attachment dispatch without publication/provider execution.
[Setup, bounded private capture schema and repeatable scenario](../guided-publication-events.md#nonpublishing-guided-prompt-dispatch-smoke)
use the same [disposable launcher and owned shutdown](../dev-bridge.md#disposable-development-smoke-recommended-for-task-fixtures). Never repurpose the
publishing `task-created` fixture or temporarily instrument it for capture-only
checks. Use synthetic inputs only; captures remain local scratch, never uploads.
This fixture proves dispatch/settlement and absence of operational effects, not
creator behavior, image decoding or actual implementation autostart.

## Duty session

Use `--source-harness --rpc-fixture duty-session` with fixture AGENTS.md exactly
`# Disposable duty-session smoke`, an epic `E0001-<slug>` and two unfinished
tasks in it. The fixture Duty writes `briefs/duty.md`
and links it, so check its **Brief** tab. Its planner-following path runs with the
[guided-creator fixture](../guided-publication-events.md#guided-autostart-fixture). Once the app is running, save the first
task's checklist as Done with a current **Closed at**. The offline fixture runs
the real duty commands: it lists the item, launches a reviewer, records the marks
and closes the reviewer. Results are in `duty-commands.jsonl` beside the fixture
folder. Confirm one idle **Duty** row remains under **Open**, then mark the second
task Done the same way. The same Duty session should handle it from one new-work
notice and stay open. No provider is contacted.

To start a named task, send the Duty tab `Start epics/E0001-<slug>/<task>`; it
cites that message with `--operator-message`. Add `with model fixture/refused` for
a start that fails after its session opens.

To inspect the Review tab, place `hold-review-verdict` and `hold-review-reply`
next to the fixture workspace before closing the task. Select the launched reviewer
and check that Review is absent. Remove `hold-review-verdict` to let the reviewer
append through the source helper; Review should appear without a reload. Remove
`hold-review-reply` when finished inspecting it so Duty can close the reviewer.

For failed CI use `--source-harness --rpc-fixture duty-failed-ci` on a workspace
from `tools/pivan-harness/tests/fixtures/task_created_rpc_driver.py --prepare
<new-scratch-root>` (its `scenario/ws`). The launcher seeds it: `E9999` lists the
repository and so owns its failed runs. The provider and Pi transport are
synthetic; monitor, native app, helper, catalog checks, local-bare-origin
publication and the task Start are real. It proves nothing about real GitHub or a
model's judgement. The provider runs on real time and `provider.json` beside the
scenario selects the runs: a new `nightly` ID with a current `nightlyAt` is
repaired and started, a new `ci` ID with a current `ciAt` is declined. Remote CI
picks a change up at its next check, at most three minutes later. Change the
provider after the first round to exercise a later failed-run notice in the same
Duty session. To repair a declined run, send the Duty tab
`Repair run <id> anyway`.
