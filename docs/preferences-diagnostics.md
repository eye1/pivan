# Preferences and diagnostics

## Ownership and contracts

`features/preferences/ui/` owns Settings, About, memory and scaffold-divergence
presentation. Its `application/` owns thinking choice and workspace reset;
`domain/` owns thinking previews, About text and sparkline projections.
Reused JSON codecs, memory display/trend, action-log bounds
and v2 export projection live in `shared/diagnostics/`, without browser, Redux,
Tauri or clock dependencies. `shared/diagnostics.ts` owns native wire DTOs.

About retains ordinary **Copy diagnostics**, dismissal, build/workspace/tool
information and template drift. Runtime CLI tools
are a presentation projection in `domain/aboutSummary.ts`: Pivan-provided rows (only
exact `Pivan-managed`, `managed` and `bundled` origins) list first under one
"Pivan-provided" heading, and all other rows follow under "Not Pivan-provided". Node
is a `bundled` row. Copy diagnostics uses the same order and
labels. Unknown provenance is never shown as managed. It has no memory
reclaim/restart or clipboard memory-export action, dedicated collector, lifecycle
subscriptions or pressure policy. `ui/copyDiagnosticText.ts` only copies the
ordinary diagnostic summary and reports unavailable/failed clipboard writes.
Opening or closing About does not collect a memory export or stop sessions.
Build shows the passive native `uiReloadCount` snapshot beside Commit, including
zero, and the native `processUptimeMs` as **Running time** in the third slot. It is sampled on mount through the existing About request, with no polling
or reload control; request failures never fabricate zero. See
[reload semantics](session-lifecycle-diagnostics.md#passive-about-ui-reload-count).

The independent dev bridge loads About/memory inputs in parallel and samples DOM,
origin and current-store ownership before calling the shared v2 projection.
The existing `pivan.memory-diagnostic.v2` schema, bounds and privacy contract remain;
legacy `about-dialog` provenance is compatible data, not a supported UI action.
Ownership counters synchronously read current store indexes at sampling time, without
full-buffer subscriptions/caches. The pure `shared/diagnostics/memoryOwnership.ts`
projection is fixed-key and length-only, with bounded index/hunk scans and explicit
lower-bound truncation. Older callers have null ownership, not zero. Logical UTF-16
slots can overlap/alias; intentionally open review snapshots may outlive sessions.
Neither is a physical-memory or leak claim. See [memory export interpretation](dev-bridge/diagnostics.md#production-memory-diagnostic-export).

### Passive session-shell observations

`lib/sessionShellLifetime.ts` is a platform-owned, document-local weak observer,
not Redux or UI state. The session-launch hook registers committed summaries and
the two isolated callbacks without sharing provider lexical scopes. Only the
existing explicit export samples its fixed windows; the shared v2 projection
copies numeric fields and fixed roles. No extra About UI, timer,
finalizer, strong target history, snapshot, GC or native command is introduced.
See [bounds and interpretation](dev-bridge/diagnostics.md#passive-session-shell-lifetime-observations):
noncollection is inconclusive, evictions/resets are not reclamation, and counts
are not bytes, reference paths or a leak/prevention verdict.

### Pivan source available for changes

In **App Settings → Workspace**, turn this on if the workspace can change Pivan’s own
source, for example in a fork. The choice is saved locally per workspace and defaults
Off for a new workspace root. Settings shows the last acknowledged value if a save fails.
About [template repair](#about-workspace-template-observation) checks the saved choice
before looking at local Pivan source or requesting source work. The setting does not
certify that a checkout exists or authorize editing or publishing it. See
[session startup](session-launch-workflows.md#public-contracts-and-single-owners) for when
new sessions pick up the choice.

### Reopen AI sessions on launch

App Settings → AI sessions holds the **Reopen AI sessions on launch** toggle, on by default and stored as `pivan.restore-open-sessions`. Its behavior, record and skip rules are owned by [session launch workflows](session-launch-workflows.md#reopening-open-sessions-on-launch).

## Model and thinking defaults

**App Settings → AI sessions** stores Planner, Implementation, Epic assistant and Repair & cleanup model/thinking pairs in app-wide `pivan.ai-session-defaults`. Missing pairs and fields load as unset. Resetting stores `null` for that field only; explicit `off` is a choice, not a reset. The Repair & cleanup group shows unset fields as **Same as Planner**, and its thinking picker uses the effective model. These are local preferences, not Pi global settings or updates to running sessions. [Launch and Resume routing](session-launch-workflows.md#launch-preference-precedence) owns when each pair is used.

Settings prepares future-process model choices while open through the existing
[shared preparation resource](session-interaction.md#model-choices-and-authentication-presentation).
The model picker opens immediately, including during preparation. Exact thinking
metadata already available for that group's model can open its chooser without waiting
for another provider. Otherwise thinking remains capability-dependent; no levels are
invented. A competing picker gesture, changed default/workspace/integration context,
Escape or disposal retires pending thinking intent, so a late reply cannot reopen
obsolete choices or report an obsolete failure. Preparation never saves defaults;
only deliberate model/thinking selection or clear does so.

`application/chooseDefaultThinking.ts` settles current intent; Settings owns its
lifetime and presentation. Evidence: `chooseDefaultThinking.flow.test.ts` and
`appSettings.journey.test.tsx`. Start's shared-owner/default-path
compatibility is exercised by `KanbanStartTaskDialog.test.tsx` and
`kanbanBoardPane.journey.test.tsx`. No live-worker catalog, launch verification or task-chain
authority is derived from prepared choices.

## Needs-you notifications

**App Settings → AI sessions → Needs-you notifications** is on by default and
applies across workspaces. Turn it off to stop Pivan sessions from posting
notifications. Pivan uses its own needs-you sound. macOS System Settings still
controls Pivan's notification permission and whether sounds play. See the
[live-session command](session-event-workflows.md#needs-you-notifications) for
delivery results and click behavior.

**Speak notifications**, in the same section, is off by default. It reads the
needs-you reason without the ticket number that Pivan adds on screen, and reads
keep-awake messages in full. It uses the Mac's system voice after the usual sound
has had time to play. It speaks only if macOS accepted the
notification, but it can speak even during Focus or Do Not Disturb. This setting
is independent of **Needs-you notifications**. Speech can be dropped if too many
messages are queued or cut short after 30 seconds.

## Keep Mac awake while sessions run

The app-wide toolbar toggle is off by default and persists in native settings.
When enabled, Pivan prevents idle system sleep while a live AI session is in a
turn, running a command/tool or compacting. A session waiting for a dialog or
questionnaire answer does not count as working. Background jobs do not count.
The display may turn off or lock.

While that hold is active and the Mac is on AC power, closing the lid does not
sleep it either. There is no second setting.

- On battery, on a UPS or with an unknown power source, closing the lid sleeps the
  Mac. Unplugging with the lid already closed sleeps it at once, without a
  notification.
- Releasing the hold, turning the toggle off, quitting, a crash or a force quit
  restores lid-closed sleep. After the completion notification a closed Mac sleeps.
- If the lid part fails, the button says so and the idle-sleep hold stays.

Known limits:

- Pivan uses an undocumented macOS switch. A macOS update can change or remove it.
- macOS power management uses the same switch. If it clears it while the lid is
  closed, for example after an external display change, the Mac sleeps. Pivan
  reports this after the wake but cannot prevent it. It sets the switch again
  after a wake or display change.
- Pivan cannot see whether another app, such as Amphetamine, also wants the switch
  on. When Pivan lets go, it clears it for both.
- macOS still sleeps the Mac when it overheats.

If the Mac will not sleep with the lid closed, restart it.

A small helper process, the Pivan binary started with `--keep-awake-lid-helper`,
sets and clears the switch. It clears it on request, on AC loss, on a signal and
when Pivan exits, and it ends with the hold. If the helper dies, Pivan clears the
switch itself. A marker file (`keep-awake-lid.marker` beside the setting) lets the
next launch clear it if both died.

Development builds leave the real switch alone. `PIVAN_KEEP_AWAKE_LID=fake`
records writes in `keep-awake-lid-fake.*` files instead, and the
[disposable dev launcher](dev-bridge.md) sets it; `real` lets a development build
use the real switch, which it then shares with an installed app.

After about 30 seconds with no working sessions, Pivan posts a completion
notification and lets go after a short sound window. If **Speak notifications** is
on and the message is queued, Pivan also waits for speech to finish, up to 60
seconds after posting. At the end of the grace period, Pivan skips the message
and lets go without a banner, sound or speech if the app started less than 10
minutes ago or it already posted the same message in the last 10 minutes. Time
asleep counts toward both windows. Reloading the window or toggling keep-awake
does not restart them. Skipped messages are not queued and do not start a
repeat window. Needs-you notifications are unaffected.
A waiting question takes precedence in the message; a different waiting count
is a different message, and only normal settlement is called “All work done.”

New work cancels the pending release. The notification uses the needs-you sound,
but is not gated by that setting. Clicking it brings Pivan forward without
selecting a session. Turning the toggle off or quitting releases without a new
notification.

`get_keep_awake_status` returns `enabled`, `holding`, an optional `lid`
(`covered`, `onBattery` or `failed`, only while holding) and an optional `error`.
`set_keep_awake_enabled` saves the native preference before applying it. Unreadable
storage is off with a visible error; a failed assertion is not shown as holding.
The toolbar reads on mount and on [status changes](integration-event-sources.md#keep-awake-status).
The native owner observes live session facts and worker exit independently of stdout;
it does not change recovery, command acceptance or session-close rules.

## Deliberate toolbar details

Full widget-owned details open on 1000 ms hover or immediate keyboard
focus, without moving focus or adding info icons. Native titles are suppressed.
Memory is the deliberate modal exception: click/Enter/Space on its native
button opens centered **Memory details**, never hover or focus alone. It uses the
app backdrop, themed header/close and bounded scrolling, remaining open through
pointer departure and live data updates. Header close, Escape or backdrop click
dismiss it; Copy values stays inside. Focus enters the modal, Tab/Shift+Tab stay
inside, and dismissal restores the connected opener without reopening. No modal action adds a sample request or collector.
Harness divergence retains full help/error content and its exact Copy payload.
Count-only workspace Git divergence waits five continuous seconds before mounting,
so brief operational push/pull convergence stays quiet. The local admission lifetime
is keyed by workspace, checkout, branch and upstream; count/detail updates do not
restart it. Clear, identity change and unmount cancel it. Explicit Git diagnostics
bypass admission immediately, including historical lock diagnostics rendered with
count styling. Diagnostic recovery starts a fresh count-only grace period. This
presentation delay changes neither source facts nor the existing Local Check and
Remote CI visibility/timing policies.
Pointer/focus travel preserves access to Copy with a 1200 ms departure grace.
Close/Escape restore opener focus without reopening; outside pointer preserves
its target action. Repair and other primary actions keep their existing
confirmation and identity checks; merely reading or copying details initiates none.

<a id="memory-indicator-visibility-and-current-run-history"></a>

## Memory indicator and current-run history

The toolbar memory indicator is always shown. EditorArea keeps it mounted across body
navigation. Its immediate/completion-delayed minute sampling continues regardless of
window visibility. The one-second age/pruning clock runs while the app window is
visible and focused and catches up on return. Completed samples are diagnostic facts
only. Neither sampling nor presentation/history authorizes a reset or substitutes
stale last-good values.

History is memory-only for the current app run: up to a rolling six hours, inclusive
at the cutoff, capped at 361 minute-cadence points. Slow collection, failures and
sleep can produce fewer points; no catch-up values are fabricated. Expiry continues
while the window is hidden, or collection is failed or pending. Cache/collection-time provenance, birth-identity
reset, last-good values, stale graph suppression and recovery remain unchanged.
The numeric history belongs to native process memory, not the React document:
main-document resets recover it through the existing serialized memory snapshot,
then ordinary polling continues. A full native restart starts empty. No samples or
markers are written to disk/localStorage. An additive
bounded cut carries birth identity and revision, with malformed/foreign/older cuts
rejected. Each new point carries the measured Backend and Frontend components from
the same primary sample; a supplied pair must be safe nonnegative integers summing
to the total. Legacy points with neither component remain total-only. Retained points
seed only chart geometry, never last-good display or effect requests; there is no
second collector or hydration timer.
The chart is an ECharts SVG line (Memory details only; a pure model in
`domain/memorySparkline.ts`, option and lifecycle in `ui/`). It uses actual available
timestamps on a time-ago x axis (`6h ago … now` hourly for a full window, finer ticks
for short runs, never fewer than four labels), preserving short-run scales. The y axis
starts at zero with 3–5 round ticks and gridlines; labels keep the MB/GB conventions
(GB with at most two decimals, trailing zeros trimmed) at a fixed 11px. Backend is
the neutral lower area and Frontend the accent upper area; their absolute stack reaches
the total, with a single latest-total marker and no trend/severity colouring. Legacy
total-only points appear separately, with gaps rather than invented component values.
The tooltip names time, components and total, or notes when the breakdown is
unavailable; metric cards keep essential current numbers without hover. Dashed vertical **UI reload** lines mark
actual main-document starts after initial startup, on the same scale, with
`UI reload <n> — <time>` in the hover text and the chart's accessible name. Markers are
retained for the inclusive six-hour window, capped at the newest 2,048
reload sequences; overflow/expiry never reduces About's cumulative count. An event
can extend a short-run axis earlier but never fabricates measurements: empty or stale
sample geometry remains suppressed. Native read/write prunes both sets independently
of frontend presentation; foreground age ticks and refocus prune the displayed history,
including during failed/pending collection.

The chart redraws for changed sample data (including the component split), reload or
minute, never for the one-second clock alone, and is disposed with the modal.

Deterministic native/trend/chart/hydration tests prove six-hour boundaries, +1ms expiry and cap. Connected
indicator/EditorArea tests prove startup with an old hidden preference, pending
success/failure, no sample storage, modal disposal, copy/Escape and navigation.
Short isolated live smoke verifies presentation, not a real-time six-hour soak.

### Separate Pi/tools footprint

Memory details groups **CLI processes** as a smaller third physical-footprint metric
beside Backend and Frontend, explicitly **not included in total**. A Pi-only fallback
also says **tools excluded**. Its measurement age is tracked independently but not displayed;
the upper age describes the primary footprint. Copy values and accessible
text match it; the toolbar and chart remain backend + verified WebContent only.
It covers this native app's live direct Pi roots and currently attached descendants,
not other apps, unrelated children, detached tools or historical spawn ownership.
The sum is per-process footprint, not unique system-wide memory. It uses first-cut
measurements only for members with the same PID and parent in both cuts and a
matching nonzero birth in both measurements. An edge seen in only one cut counts
as skipped, as does a shared edge whose measurements do not verify its identity.
The skipped count qualifies the sum, including zero when all members were skipped;
a verified empty tree shows zero without a qualifier.

A table failure, an exceeded limit, an unverified app identity or an overflowing
sum shows unavailable with a short reason. Older unavailable payloads without a
reason, invalid payloads and failed requests show plain unavailable. Pending or
aged retained values keep their pending/stale status. Primary cache replay or
failure does not suppress a fresh independent secondary result.

The existing serialized request/cadence uses one reused table and one additional
bounded two-second table cut, each capped at 8,192 rows and 128 live members.
Only shared edges are remeasured, for at most 257 additional native rusage calls.
No new poller, privilege, disk state, process-management or export-schema
change is introduced.
Native/domain fixtures cover scope, churn and cost; connected MemoryIndicator tests
protect copy/ARIA, independent freshness, unmount behavior and primary exclusion.

## Scheduler execution visibility

The toolbar Scheduler dialog is **observation-only**. While open (and only then) it reads `get_scheduler_observations` plus process-memory frontend facts every two seconds in a completion-delayed loop. Opening, reading, Close and Escape never request a poll, scan, sync, cleanup, merge, worker or preference change, and it never mounts Git's effectful background projection.

**Rows**, in fixed order (activity never reorders or hides them): Workspace state validation → automatic workspace Git → Remote CI → task and system temp folder cleanup → stale dev-process cleanup → storage estimates → native lifecycle heartbeat. There is no Network recovery job. Row visibility does not affect job eligibility, cadence or priority. What each row means:

- **Workspace state validation** (`local-check`): validates local harness/task state and repairs generated summaries; no worktree deletion or hosted CI.
- **Remote CI**: immediate, then at least 180 s between starts (57 s of work leaves 123 s); lower requested intervals clamp to 180 s; an overrun gets one opportunity without overlap or catch-up.
- **Task and system temp folder cleanup** (`retention`): removes eligible closed-task resources and supported temporary items per the [retention policy](task-scratch.md#automatic-terminal-task-retention). Local branches and workspace folders stay. Runs at open/resume, then hourly after each run; nothing hurries it. Then: [session copies](kanban-workflows.md#saved-session-copies) and [daily cost](kanban-workflows.md#daily-session-cost), not shown here.
- **Stale dev-process cleanup**: stops eligible leftover task-testing servers/apps (for example an orphaned Vite server), skipping active, protected or ambiguous groups. It stops processes, never files or worktrees.
- **Storage usage estimates** (`storage-usage`): see below.
- **Native lifecycle heartbeat**: writes a bounded diagnostic log entry; success means only the entry was written.

Memory sampling, task launch reconciliation and quiet-turn status checks run and collect observations independently of the dialog; they have no Scheduler rows or details. Reconciliation checks already-authorized requests through normal launch gates; a check result is not proof of launch, readiness or an empty queue. Inspect retained request/session evidence rather than retrying. For quiet-turn checks, a send acknowledgment is not completion; only a matching state response completes a check. Session and publication/handoff diagnostics stay in the originating Session (no readiness polling).

**Success is narrow.** For every row, Success means only that the execution completed without reported errors, not that anything was deleted, stopped or healthy. Admitted cancellation or suppression is neutral; missing, malformed or unavailable data shows unavailable, never green; "no completion observed" is unknown history.

**Classification** follows structured owner results: monitors fail on execution errors or missing prerequisites (an observed failed CI verdict alone does not; remote contention is neutral); maintenance fails on a failed sweep/helper or failed count (cancelled is neutral); Git skipped/partial follow-up is neutral and errors fail; process cleanup with errors fails (disabled is neutral); heartbeat uses the actual log append result.

**Cleanup failure detail.** The latest failure shows the failed item count and up to three examples by task ID, resource type and reason, plus any system temp errors. A sweep timeout or helper error gets its own message. No file paths or raw errors appear.

**Storage estimates detail.** Initial observation, then five minutes after completion. **Success** includes ordinary waiting: due folders, a reached scan budget, changing files, a listing that carries over, or shared files to recheck. One folder read error or physical change is retried without a warning. A repeat on the next attempt, a folder that cannot be measured safely or would exceed an accounting limit, or sizes not saved to disk show **Completed with warnings**. The warning distinguishes a workspace-wide limit from a single folder being too large. An unsafe scope or failed folder listing shows **Failure**; cancellation is neutral. The summary counts waiting folders and folders with warnings separately. The collapsed **Storage diagnostics** shows used / limit for cataloged folders, committed directories, shared files and shared-file entries (one per measured folder containing a shared file). It also shows raw coverage, waiting and failure counts, unresolved shared files, save cause and up to eight opaque folder diagnostics. IDs expose no paths or task text. Absent historical fields mean unavailable, not "no failure". See [Files storage estimates](workspace-browsing.md#files-storage-estimates).

**Presentation details.** Latest execution shows outcome, localized start time, instance attribution and **executed in** duration (`7s 120ms`, `85ms`, `0s` below a minute; `1m 0s`, `60m 0s` above, no wrapping); missing timing or clock rollback shows `executed in —`. Running keeps the previous result. Refresh keeps open disclosures; modal Tab/Shift+Tab covers visible controls and focus returns to the opener.

**Ownership.** `shared/schedulerObservations.ts` owns the framework-free contract, bounded registry and inventory projection; `lib/schedulerObservations.ts` is the frontend process-memory adapter; native `scheduler_observations.rs` owns native facts, copied by the Tauri command without IO. This is diagnostic memory, not Redux UI intent, job authority or persisted history: one current attempt and latest completion per job/scope, at most 32 retired scopes, no prompts, tool inputs or raw provider output. Generation/attempt identity rejects stale results. Starts are recorded after owner eligibility checks (automatic Git after mutex, preference, generation and resource admission). Observation can never change job results, timers, cancellation, notifications or authority. The development/full bridge `scheduler-smoke` seeds `[fixture]`-attributed presentation facts only; production rejects it.

## Scheduled cleanup settings

Settings presents five whole-hour expiration fields and saves changed, valid policies
after a short typing pause. A dismissal flushes a valid pending draft; writes are
serialized against the latest acknowledged revision. A reopened form waits for an
outstanding save before editing its snapshot. Errors stop automatic retry and offer
an error-only reload; a new edit is required after recovery. `uiPrefs.cleanup` is the
single native snapshot/request/error projection; only unsaved numeric text is
component-local. Typed services validate native responses, thunks reject late read
acknowledgments and prevent reads/parallel commands from retiring a pending save.
Fresh reads never invent defaults after failure. Native atomic revision-checked
persistence is installation-wide, independent of workspace selection or browser storage.
Opening, reloading and saving only perform configuration IO, never retention start/stop
or a sweep. Each ordinary helper sweep reads one immutable snapshot; changed settings
apply on subsequent opportunities. Periods are independent even when evidence
retention is shorter than disposable retention. See
[configuration and containment](task-scratch.md#automatic-terminal-task-retention).

## About workspace-template observation

About mounts a local `WorkspaceDriftIndicator` keyed by the selected Redux workspace
root. Its hook checks on open and on explicit **Recheck**. Closing, reopening or
changing roots invalidates late UI responses. Checking clears earlier
results. Not checked, checking, clean, drift and unavailable remain distinct;
unknown/error never means clean. Healthy status stays one compact row; actionable
details expand explicitly and show at most eight owned paths or a bounded error.
After the first selected workspace is available, a separate launch-local read-only observation emits at most one transient warning for confirmed missing or changed owned files, directing to About. Root changes or disposal retire pending results; errors and invalid reports produce no warning. This observation does not gate startup, change selection, or replay on About checks or later workspace switches. There is no global drift slice, persistent banner or Settings duplication.

The typed `check_workspace_template_drift` command checks the requested root against
native selection before/after observation. It reuses embedded scaffold ownership and
normalized-byte comparisons, reads only fixed owned paths (256 KiB each), rejects
symlink components and returns I/O failure as unavailable. Mutable seeds and extras
are not scanned. Prerequisite/setup checks remain unchanged; no Pi/auth probes,
selection, writes, adoption or worker starts are performed.

When required files differ, **Repair** opens one ordinary AI session for the selected
workspace. The opening prompt contains bounded local Git and exact-byte match facts,
not file bodies. If the handoff cannot open, About shows a short error and **Recheck**
still works. About itself does not change any workspace files.

The session fixes clear operational drift using the running app’s exact template bytes,
keeps any replaced original as a local backup, verifies remaining drift and reports
where it left the backup. If the change belongs in the scaffold instead, the session
requests a guided ticket, without editing the Pivan checkout or starting implementation.
With **Pivan source available for changes** Off, it neither inspects local Pivan source
nor requests source work. If the direction is unclear, the session asks in chat before
changing files or requesting a ticket.

## Claude Code subscription

The feature-local `ClaudeCodeSubscriptionSection` uses one acknowledged native
`uiPrefs.claudeCode` projection and typed service/thunk IO, never browser persistence
or Pi package settings. Native setup performs one passive executable-presence check;
Settings reads cached results and unavailable-only Recheck is explicit. Confirmed
saves apply app-wide to future Pi processes, not current sessions/models. Request IDs
reject late replies and saves/rechecks exclude overlapping UI IO. Missing CLI cannot
enable; saved On remains disableable. The adjacent accessible disclosure retains the
full historical warning; essential billing/privacy/application meaning stays visible.
[Integration behavior and limits](claude-code-subscription.md) owns the full contract.

## Web Inspector opt-in

Settings → **Diagnostics** shows `WebInspectorSettingsSection`, a switch backed only
by `get_web_inspector_status` and `set_web_inspector_enabled`. The native
`WKWebView.isInspectable` readback is authoritative: no Redux, `localStorage` or saved
preference exists, and opening Settings queries it again. The app starts not inspectable
(`devtools: false` stays in every window config); only the main window can enable it,
on macOS 13.3 or newer. Enabling takes effect without a restart. Closing Settings leaves
it on; disabling or quitting Pivan revokes it. A failed or late acknowledgement leaves the
state unknown, with a visible refresh, never an assumed rollback. There is no dev-bridge
route. The [heap snapshot runbook](web-inspector-heap-snapshot.md) owns the procedure.

## Retained outer owners (intentional, not pure by directory)

- `store/slices/uiPrefsSlice.ts` remains the sole shared-consumer Redux owner;
  selectors and lazy storage initialization live alongside it. The shared codec
  preserves permissive JSON parsing; `lib/pivanStorage.ts` owns browser namespaces,
  migration and failure handling.
- `lib/memoryDiagnosticExport.ts` retains clock-defaulted browser export and
  explicit ownership sampling; pure projections delegate inward. The bridge owns
  its retained DOM sampler and delegates lifecycle counts to the shared projection;
  the unused About-only DOM sampler and lifecycle facade are removed.
- `lib/performanceTrace.ts` and the action-log middleware are shared instrumentation
  with separate [opt-in controls](state-architecture.md#action-log-and-perf-trace).
- `hooks/useDevBridge.ts`, capture helpers and typed About/dev-bridge/state-log
  services remain browser/native adapters. Production opt-in gates are unchanged.

Exact public feature entrypoints and retained outer imports are checked in
`frontend-tooling/frontend-ownership.json`. [App composition](frontend-app-composition.md)
closes shared state/store/hooks, platform services, modal/tooltip leaves and root
DTO routing. Removed feature paths have no compatibility facades.
