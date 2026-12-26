# Session launch workflows

The session-launch feature owns frontend ordinary launch/close/resume coordination and guided Create
launch, not native admission/process ownership, Kanban execution, or transcript/auth.

Background creator delegation: [public input, lifetime and authority](task-create-session.md). `useCreatorRequests` reconciles native facts through the existing guided thunk without landing navigation or a success readiness notification; the user selects the registered creator in Sidebar AI Sessions. Manual Create requests foreground landing. Request defaults ignore the remembered autostart Boolean.

## Public contracts and single owners

Read this API core, the [behavior matrix](#behavior-matrix) and
[cancellation](#approved-cancellation-correction) for launch changes.
Add [durable display identity](#durable-session-display-identity) for grouping/Resume,
[composition and repair adapters](#launch-composition-and-repair-adapters) for those
consumers, [launch preferences](#launch-preference-precedence) and
[sampling compatibility](#preference-sampling-compatibility) for model/thinking,
[Open AI sessions](#open-ai-sessions) for coordinator grouping, and [Resume](#resume-restoration-and-picker)
or [Pinned AI sessions](#pinned-ai-sessions) for history restoration/discovery.
Lifetime changes also require [callback capture](#callback-capture-lifetime);
shared launch changes union
all affected readers rather than treating a matrix row as the full contract.

- `features/session-launch/application/index.ts` exposes ordinary/guided workflows,
  provider-owned launch lifetimes, close sequencing and preference precedence.
  Application/domain imports are framework-free and dependency-checked, including
  type imports. Capabilities express session outcomes, not stores or React setters.
- `features/session-launch/hooks/usePiSessionShell.ts` retains the public React
  context. `openPiSession` still returns the new ID synchronously (or null without
  a workspace). The provider owns pending tab details, drafts, composer focus and
  portal placement. The tab highlight follows the harness selection, pending or registered.
- `features/session-launch/hooks/useEditorPiSessionLaunchActions.ts` binds intake,
  epic launch and local Check/harness-sync repair gestures to the application
  workflows. The dialogs own submit state and cancellation; cancelling intake starts
  nothing. For Remote CI Repair, app-level `EditorKanban` composes deterministic
  owning-task publication with normal Kanban Start; see [repair ownership](monitoring-workflows.md#explicit-remote-ci-repair).
- `domain/shellModel.ts` owns tab merge/selection/close policy. Naming transactions
  live in `adapters/sessionNaming.ts`, retaining native mutation serialization and
  confirmed-name authority; no new display-name state is introduced.
- `application/modelPreference.ts` and `thinkingPreference.ts` own preference
  decisions using explicit capability arguments. `adapters/defaultModel.ts` and
  `defaultThinking.ts` supply the existing typed RPC defaults and legacy settings
  fallback. The outer feature entrypoint composes those policies for launch.
- Native GUI process startup appends the compiled shared stop-message rule and
  questionnaire clarification guidance alongside the existing skill context, including
  idle and resumed processes. The [stop-message rule](../src-tauri/harness-prompts/operator-stop-messages.md)
  owns the decision to ask for operator input and the wording of mid-work stops.
  It is system context, not another initial user message; live processes are not retrofitted.
- Native startup also samples the [workspace source setting](preferences-diagnostics.md#pivan-source-available-for-changes)
  for each new Pi process. It exports `PIVAN_SOURCE_AVAILABLE` as `1` for On or `0` for Off,
  also inherited by Bash calls. A read failure logs a diagnostic and uses `0`; running
  processes keep their launch value. Outside this launcher, treat an unset value as Off.
- `prompts/` owns guided/epic/repair builders. Guided assembly and validation are
  separate from native template loading: preparation captures the clock and validates
  before IO; the builder loads once and renders the original bytes. Guided input
  formatting owns only supplied data; direct and compiled layouts own the hierarchy
  and share local contract-block composition. Readiness includes unconditional chain
  declaration and Start configuration; image retention and captured-opt-in handoff
  remain independent conditional tails. Categories and launch semantics are unchanged.

## Initial CLI orientation

Native startup runs the [installed CLI’s top-level help](cli/runtime.md#installed-command)
for a fresh working conversation (including guided Create, Start and repair), using
its trusted launcher or the explicit development harness adapter. Launch intent,
not the presence of a transcript path, distinguishes a fresh worker from Resume.
Saved-history Resume, including pinned and app-restored sessions, picker-only launches
and resource-free probes do not run the lookup.

The lookup has a one-second deadline and bounded output. Unusable help yields a short
unavailable notice and a native diagnostic, not a launch refusal. Pi puts the catalog
in the fresh conversation’s system context for model requests, without adding
messages, tool events or saved transcript entries. Switching history in the same
process does not carry the catalog forward. This reference grants no permission
and does not change runtime admission or command-specific help.

## Shared task guidance

Fresh Guided Create conversations (direct or delegated) and fresh dispatcher
workers receive `task/SKILL.md`, `task/task-state.md` and `task/kanban-stages.md`
in that order. The launch paths send an explicit context-only role; unknown or
absent roles, Resume/restoration, picker/probe, ordinary, epic, reviewer and
standalone repair do not receive the guides. A reserved worker transcript does not make
Start a Resume. The hint is independent of display identity and Start authority.

Native startup uses the exact text and advertised paths of the validated bundled
generation. Pi consumes the startup value before tools run and adds one system
section from the first request through the conversation, without writing the
contents to the user prompt, transcript, tool events or logs. Shutdown and history
switch discard it. CLI help success is not a prerequisite, and mandatory package
validation still fails closed. [Workspace read rules](bundled-harness-skills.md#reads-and-optional-plugins)
cover absent or unusable context; Pivan supplies bytes, not proof the model followed them.

## Durable session display identity

Known epic grouping and session type (epic/creator/task/reviewer/duty/other) are
optional native metadata, independent of the Pi-owned name and transient launch
claims. They place and mark sessions, and the type also decides two roles: the
reviewer role and [epic assistant authority](session-event-workflows.md#epic-assistant-authority). Native context changes and correlated saved
identity observations publish a bounded, atomic sidecar bound to canonical workspace,
transcript/header and file inode. A successful fork or clone keeps the source's
validated epic and known display type in Sidebar AI Sessions and saves them for the
new conversation without rewriting the source companion. Cancelled copies change
neither association. Other identity-changing commands revoke inherited capture;
old writers cannot replace newer associations. Selected Resume reads that exact file's
companion before startup, validates workspace/catalog membership and projects it through
the existing placement/interaction holds. Known types are captured at ordinary/epic,
guided and task Start seams through their own option, never a Start claim.
Selected Resume's unknown type is absence, not an instruction to overwrite a known
type with ordinary. Current task/context controls association as before; an unrelated
runtime history or a different workspace discards the saved fallback. Saved types do not
supply task assignment, shell context, automatic naming, navigation or creator publication,
and only the epic assistant type carries permission. Missing metadata is compatible absence; unusable metadata is
diagnosed without blocking history Resume or rewriting transcripts. Epic-only v1 remains
group-only.

Native decides the live session's type, because a launch request can claim one. Session
names and pins prove nothing: a conversation without a saved type is an ordinary session,
and there is no guessing or backfill from old names.

| Moment                                                         | Live type                                                                                                        |
| -------------------------------------------------------------- | ---------------------------------------------------------------------------------------------------------------- |
| Fresh ordinary launch                                          | The claimed type                                                                                                 |
| Launch from a task Start, successor, repair or creator request | Never epic assistant                                                                                             |
| Resume with a saved type                                       | The saved type wins over a claimed epic assistant or ordinary; task, reviewer and duty launches keep their claim |
| Resume without a saved type                                    | A claimed epic assistant is ignored and not saved                                                                |
| Confirmed fork or clone                                        | Kept, even before the new conversation has a record                                                              |
| Cancelled or failed fork, clone or switch                      | Unchanged                                                                                                        |
| Confirmed new or switched conversation                         | That conversation's saved type, otherwise none                                                                   |

A [reviewer](task-successors.md#reviewer-launch) stays a reviewer in a conversation
that records no type.

An epic assistant can start without an epic. It is saved as an epic assistant with no
epic, shows under **Other** and has no epic shell context. It gets its epic once, through
[`session-epic`](session-event-workflows.md#attach-an-epic-assistant-to-its-epic), in the
same conversation; Resume then restores epic and role like any other epic assistant.

The same companion stores the [linked brief](session-event-workflows.md#link-a-brief-to-an-epic-assistant)
as a filename under the saved epic, so an epic folder rename does not invalidate the
link. Resume restores it; confirmed forks and clones copy it. New and switched
conversations use their own link, if any. An older app cannot read a companion with
the brief field and will not restore its saved grouping or type. Link briefs only
after updating the app and runtime together.

The reviewer type is also the session's [reviewer role](task-successors.md#reviewer-launch):
native reads it from the companion on Resume, before the session can receive task
messages or emit events, and the task link comes from the transcript path. It grants
no authority.

Sidebar AI Sessions uses the resolved type for a monochrome icon at the lower right
of Epic assistant, Create task, implementation, Reviewer and Duty rows; ordinary rows stay unmarked.
A [Duty](session-event-workflows.md#duty) row also shows the word **Duty** and stands first in its epic.
The status stays at the lower left, separate from the icon and the checklist-progress
fill. Idle and running use a dot without visible text; other states retain their words.
Status remains available to assistive technology, and the row's accessible description
identifies the type.

The v2 companion uses the same exact identity/key and generation fence. New readers
accept v1; absent fields preserve prior facts on an eligible update. Old strict v1
readers/writers refuse v2, so rollback loses display recovery but cannot erase newer
facts through that writer. This is not mixed-version display interoperability or a
bulk migration; malformed/unsupported records remain untouched.

## Launch composition and repair adapters

Thin Redux thunks remain adapters at their current paths. Selected resume history
loading retains its existing cockpit inference/artifact/diff owners; launch awaits
it through a capability rather than importing Redux into the workflow. Selected
history publishes recorded activity/diffs before awaiting inferred-task artifact IO,
so pending task reads cannot withhold valid historical edits. Resume (including reopening
on launch) skips task inference for epic assistants, identified by launch role, validated
saved display type, or the initial epic-assistant prompt when the type is unknown. A cancelled launch
rejects late history publication; activation keeps its own originating-session guards
and error propagation. Event listener readiness comes from session-events' real event
subscription through the panel callback.

Cross-owner admission is limited to named public modules, independently of internal APIs. Application
workflows, the preference-composition index, presentation parts, guided thunk and
feature-local intake helpers have only owning-feature/test callers and are not
public imports. Existing naming/preference adapters, context/provider, shell status
projection and shell-facing UI/hooks remain public for actual consumers. The
[public contract inventory](frontend-public-contracts.md) records every retained
consumer class; no facade or new provider lifetime is introduced.

`launchManualSession` owns manual mode routing: Create waits for the guided launch
before closing, Resume rejects a missing or already-open selection, and ordinary or
epic launch captures focus before prompt preparation. The New AI Session dialog
owns local submit feedback and rechecks the exact Resume file before handing off.

The dialog opens on Epic assistant every time; the last mode is not remembered. Its
picker starts on the remembered New AI Session epic, otherwise **No epic yet**, which
is local to the open dialog and never changes the remembered epic. Without an epic the
prompt is the same epic-assistant layout with its no-epic context.

`launchRepairSession` is the shared prelaunch sequence for harness sync and local
Check. It reads the dialog lifetime before building the role-specific prompt;
cancellation, a newer request or unmount suppresses late completion, and a changed
workspace refuses with recovery text. Valid confirmation forwards model/thinking
choices unchanged. The [repair diagnostic presentation contract](monitoring-workflows.md#repair-diagnostic-presentation)
owns the shared builders' literal-data formatting, finite UTF-16 budgets and zero/invalid knob handling.

About [template repair](preferences-diagnostics.md#about-workspace-template-observation)
uses the ordinary launcher, bound to the workspace that supplied the facts. Native
launch gives this child only `PIVAN_TEMPLATE_REPAIR_BYTES`, a JSON map of scaffold-owned
paths to base64 of the compiled template bytes. This is a byte source, not a filesystem
capability. About closes after initial input is sent; a failed handoff leaves Recheck
available and keeps the ordinary session’s diagnostic when a tab was allocated.

## Callback capture lifetime

The provider composes `useRenamePiSession` and `useOpenPiSession` from
`hooks/usePiSessionShellActions.ts`. Each hook creates its memoized callback in a
separate lexical scope with explicit inputs. Do not inline both callbacks into the
provider or combine them in one hook scope: alternating workspace and registered-tab
updates can link old render environments through cached callbacks, retaining whole
workspace summaries even in a callback that never reads them.

Rename captures only dispatch, registered tabs and the local-tab setter. Open retains
its render-captured workspace/preferences, readiness ref and stable setters, not
provider-created sibling callbacks. It reads current launch focus through the store,
not a latest-state ref. The process-wide default-name counter is module-owned.
Portal/draft and native lifetimes remain independent of UI focus.

The editor launch hook likewise creates its six stable dialog request/cancel callbacks
in setter-only hook invocations. Its mounted-ref effect and cleanup have their own
scope, separate from catalog-bearing callbacks that bind the application ports.
Keep these boundaries when changing dialog wiring: a callback need not read a catalog to retain its shared
render environment. Dialog identity, proposal-review cancellation and render-captured
launch inputs are unchanged; no latest-state indirection or GC trigger is added.
`EditorPiSessionLaunchLifetime.ui.test.tsx` checks mounted callbacks and the actual
installed cleanup (using pinned React 19 effect storage), request/cancel behavior
across catalog replacements and unchanged landing when prompt preparation fails.

`PiSessionCallbackCapture.test.tsx` inspects actual callbacks in its own Node/V8 worker
after alternating updates: the old provider exposes workspace/open bindings in rename
and sibling bindings in open; the isolated actions do not. It also checks independent
callback identity and confirmed-name projection. This regression uses no heap dump,
forced collection, native app or provider. Existing connected launch/resume/close
stories protect behavior. V8 lexical-scope evidence is not WebKit physical-reclamation,
whole-heap dominance or overnight termination-prevention proof.

## Behavior matrix

New AI Session (Plain, Resume and Epic assistant), guided Create and foreground
Kanban Start honor the newest focus request only while the operator stays where
they started it. Selecting a different AI session or closing the selected one,
opening Kanban, or navigating in the editor supersedes the request; launch-owned
activation does not. A pending tab and the Cockpit share one selection: registration
resolves that identity without selecting a different tab. Superseded launches still
publish session, prompt and warning facts without taking focus.

| Flow                              | Preserved sequencing and outcome                                                                                                                                                                                                                                                                                                       |
| --------------------------------- | -------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Ordinary                          | Pending tab/selection synchronously; native start → name acknowledgment → model → thinking → initial-prompt fact → registration/warnings/eligible focus → prompt transport.                                                                                                                                                            |
| Guided                            | Prepare prompt → connecting/start → opt-in native consent → name acknowledgment → best-effort provenance → preferences → initial-prompt fact → registration/eligible landing/running → prompt transport → warnings.                                                                                                                    |
| Resume picker                     | Skip fresh preferences; wait for response-listener readiness before listing. Await exact-file switch, saved-setting restoration and history before enabling input.                                                                                                                                                                     |
| Selected resume                   | Capture read-only saved settings before exact-file startup; restore missing/unusable preferences silently, await listener, hydrate history, then refresh state/messages. After restoration completes, refresh state/stats so guarded startup counts are recovered. No switch-origin command or initial prompt; existing name retained. |
| Close                             | Clear tab/drafts and session/cockpit/diff facts; choose remaining active session; cancel pending frontend lifetime; await native close. Native rejection still propagates.                                                                                                                                                             |
| No workspace / cancelled intake   | No new session; context returns null / intake closes without launch.                                                                                                                                                                                                                                                                   |
| Name/start failure                | Preserve existing error wording and no successful registration.                                                                                                                                                                                                                                                                        |
| Preference failure                | Nonfatal warnings and original fallback; overrides win, no extra default application.                                                                                                                                                                                                                                                  |
| Guided consent/provenance failure | Consent failure retains manual-Start warning; unavailable provenance does not block creation or acquire naming authority.                                                                                                                                                                                                              |
| Guided prompt rejection           | Existing landing and prompt facts remain; thunk records workspace failure. Prompt **facts**, not transport acknowledgment, precede navigation.                                                                                                                                                                                         |

## Launch preference precedence

Explicit per-launch choices win field by field. Otherwise, plain sessions, guided
Create (foreground or delegated), and side sessions such as template review and stand-alone
repair use **Planner**. All new epic assistants use **Epic assistant**, regardless of
template or whether an epic is selected. Kanban workers use **Implementation** for
manual and automatic Start, including guided autostart, successors and Remote CI Repair
that creates and starts a task. An unset field leaves Pi's choice in effect, not another
role's default. See [Settings ownership](preferences-diagnostics.md#model-and-thinking-defaults)
for persistence.

Create task keeps planning and implementation override controls independent. Optional
implementation selections are captured once
with autostart consent in the live native origin before the planning prompt, then used
only by its [verified background handoff on creator idle](guided-publication-events.md#opt-in-verified-implementation-handoff).
Fresh dialogs reset both selections; only the existing autostart Boolean is remembered. Opt-out omits implementation choices.
Failed model discovery/configuration does not block default-only planning; existing
warnings and fallback remain authoritative.

The shared pre-launch fieldset prefers exact per-model thinking lists (including
additive values), or `off` only for explicitly non-reasoning models. Selected models
without exact metadata offer the standard `off`, `minimal`, `low`, `medium`, `high`,
`xhigh` **unverified preferences**, not capabilities. The choice stays local, resets
on model switch/clear, and is submitted in the unchanged override shape. Ordinary,
guided and Kanban launch still verify the active model before applying thinking;
unsupported or unverifiable requests warn and use Pi default, never an unsupported
command. No-model and unset choices retain App Settings/Pi default behavior.

## Durable session catalog

Native discovery lists regular files under `HOME/.pi/agent/sessions` by mtime,
with exact-path tie ordering. This uses native `pi_agent_dir`'s HOME, independent
of `PI_CODING_AGENT_DIR`. The schema-v1 record lives at
`HOME/.pi/agent/pivan-session-catalog-v1/records/<sha256(exact UTF-8 absolute path)>.json`.
It contains `schemaVersion`, `path`, nullable `sessionId`, nullable authoritative
`name` (null clears), bounded `fallback` and nullable `cwd`. It carries no messages
or authority.

The separately materialized `pivanSessionCatalog.ts` loads explicitly with the
boundary runtime and skills; `--no-extensions` disables user discovery. It reads
current identity/name facts on Pi `session_start` and `session_info_changed` and
atomically replaces a complete record through a unique same-directory temporary.
A session without a file publishes nothing. An unnamed session captures its first
usable in-memory user fallback once; later appends do not rewrite names and a
clear cannot revive an earlier explicit name. Write failure reports bounded
stderr/UI diagnostics and retains the last complete record without failing the
session. A later successful rename updates the record; no timer, retry queue,
on-Resume comparison or append-based freshness check repairs a missed rename.
The producer neither renames Pi nor restores task authority.

Complete records require no transcript reads for **All** (unscoped discovery).
Only absence triggers full extraction and create-only repair; a racing live
replacement wins. Invalid records and extraction or storage failures are errors,
not repairs. For an epic filter, discovery joins display grouping through a
bounded sidecar inventory and at most two 8192-byte current-header checks per
relevant history, without message hydration. Missing or unusable grouping yields
an unassociated result with diagnostic fallback; catalog errors still fail.

## Resume restoration and picker

Resume has no model/thinking override controls and rejects old override effects at the launch boundary. Pi restores current-branch last-effective values; the existing history reply's `savedSettings` companion distinguishes saved settings from runtime fallback before startup can append defaults. `session-interaction/application/resumePreferences.ts` retains valid choices (including `off`) and applies defaults only where restoration is absent/unusable, model before capability-verified thinking. Managed task Resume uses Implementation. For exact-file Resume and in-panel switching, the target history's validated native `task` type selects Implementation and `epic` or `duty` selects Epic assistant; missing, other, or unusable identity uses Planner. Labels, the current panel's role, and inferred task associations do not supply a default role. Startup reopen reuses these paths. Its typed adapter confirms effective state and uses independent non-refreshing provider auth plus file-only catalog discovery for model fallback, without opening a picker or writing global preferences. Real file/state/transport failures and absence of any usable model remain failures. Transient per-session Redux restoration state blocks input until preferences/history finish; late disposed replies cannot unblock another session.

**Resume epic scope.** The compact Epic chooser lists **All** followed by the workspace epics. It starts from the existing remembered New AI Session epic resolver, or **All** when none is valid. **All** includes every local history regardless of epic or workspace association; a real epic matches validated saved association in the selected canonical workspace. Choosing a real epic in this chooser writes the shared remembered New AI Session epic, so Create task and Epic assistant follow it too; choosing **All** narrows only the open dialog and never changes that remembered epic. Neither choice assigns launch context. Scope and literal search intersect before paging. Workspace/scope changes immediately hide old results and revoke selection/cursors and pending resolver handoff; unavailable epics fall back to All. Native grouping inventories optional sidecars once and validates bounded current headers only for relevant candidates, using existing exact identity and diagnostic fallback. It never guesses from titles or hydrates message bodies.

**Resume picker paging.** New AI Session Resume browses 100 histories per page
(**Load more** / **Previous**), using the [durable catalog](#durable-session-catalog).
Search matches all local labels, paths, header IDs and filename run IDs with a
trimmed, case-insensitive literal query, separately from pagination. Continuations
bind the canonical workspace, typed epic scope, query, relevant association,
membership and displayed facts. Changed views refuse with Retry; a failed page
in the same view keeps visible rows. A query change resets rows, cursors and
selection. Dialog-local `useResumePicker` owns paging and one active plus one
replaceable pending request, with debounce, stale-publication checks and immediate
native cancellation on query/Retry/exit/close. Live session updates trigger no
catalog reads. Discovery never selects automatically or writes transcripts.
Resume reads the explicit file, never resolving by name.

**Already open.** Histories open in a Sidebar/Cockpit tab (current `activeSessionPath`, or a selected-resume tab's launch target until RPC identity is known) are disabled rows with a visible, accessible **Already open** reason. Closing the last tab restores eligibility without refetch. Selection/Start and the post-resolver handoff both recheck current membership. This is frontend duplicate prevention, not a cross-window or native file lock.

**Recorded-session shortcut.** Task Details can resume its recorded history directly; `useRecordedSessionResume` reuses this exact-file availability and open-membership recheck and the same `openPiSession` selected-history launch, so the dialog and shortcut share one behavior. Behavior and reasons: [Kanban workflows](kanban-workflows.md).

## Open AI sessions

The Sidebar's **Open** view groups task creators and workers beneath their open coordinator. A delegated creator belongs to its delegator before publication. For a published task, use its creation owner if open; otherwise use the first eligible watcher in Sidebar order. A session is not its own parent, and a session assigned to the same task cannot parent another session on that task. Groups have one level: a child cannot also be a coordinator, and cyclic links do not group any of their members.

The coordinator keeps its position under its own epic. Its children keep their existing relative order directly beneath it, even when they belong to another epic. If the coordinator closes, children return to normal epic grouping unless another eligible parent is open. Resuming the same transcript makes the coordinator eligible again. The tree does not create, pin, start or close sessions, and does not change [Pinned](#pinned-ai-sessions).

**Follow-up** appears beside the type icon and in the accessible description for workers started at or after the task's first reopening. Pivan compares the local launch stamp in the worker transcript name with the first Done → Coding transition and requires a launch attempt above 1. Resuming a transcript does not change its badge. The badge does not depend on other tabs or on the worker still owning the task.

Groups start expanded. A coordinator's chevron toggles its children and shows their count when collapsed, with a running count in the tooltip. Use Enter or Space on the chevron, or Right/Left on the coordinator's session button. Collapsing with focus in the group returns focus to the coordinator. Collapse choices are remembered during the app run; selecting a child reveals its group once, and another manual collapse is respected until selection changes.

The Open view reads the selected workspace's existing [task watch and creator links](session-event-workflows.md#watch-a-task-and-message-its-session), not a new store. A native change hint refreshes the projection; the existing pointer/press hold defers regrouping. A failed read is diagnostic-only and falls back to the flat Open list.

## Pinned AI sessions

The Sidebar's **Open** view shows live tabs; **Pinned** shows explicit bookmarks under one heading per epic, in epic-number order like Open, with **Other** last. Pins keep their pin order within each group. Start and ⌘1 select Open. Only epic assistants and plain sessions with a known history file can be pinned. While the session is open, its current label and any known epic shown in Open refresh the pin. An unknown epic does not clear a saved one, and closing the tab keeps the pin's last saved group.

`pivan.pinned-ai-sessions.<encoded workspace root>` holds a versioned per-workspace list of exact history paths, labels, display kinds and optional epic IDs. It holds no transcript or draft content. A full record (64 pins) refuses the next pin without evicting any; unknown record versions are left untouched.

Pinned entries select an existing tab by path. Closed entries use the normal exact-file resolver and recheck current workspace and open tabs before launching selected Resume. The pin supplies the label, plus the epic if it is still in the workspace catalog; the role comes from the conversation's [saved type](#durable-session-display-identity), and the pin does not supply task or shell context. An unavailable file stays pinned until removed. Pin persistence is independent of [reopening on launch](#reopening-open-sessions-on-launch) and never sends Continue.

<a id="reopening-open-sessions-on-launch"></a>

## Reopening open sessions on launch

With **Reopen AI sessions on launch** on (the default, App Settings → AI sessions), a cold app start reopens the AI sessions that were open in the selected workspace. It reuses exact-file Resume; it adds no launcher, worker persistence or lazy tabs.

- **Record.** `pivan.open-ai-sessions.<workspace root>` in `localStorage` holds a versioned record of up to 64 entries: history path, kind (`ordinary`, `epic`, `creator`, `task`), label, last observed status (`running` or `idle`) and, for task entries, task path and run ID. It holds no transcript or draft content. `useOpenSessionRestore` keeps it current from tab and status changes, coalesced over 250 ms and not dependent on an exit handler, so a crash still leaves a usable set. A tab without a history file and a duty session are not remembered; closing a tab removes its entry. Entries not yet reopened this run are kept.
- **Cold start.** `restoreOpenSessionsOnLaunch` (application) reads the native process ID (`frontend_recovery_begin`), claims the record for that process before opening any sessions, and replaces the record tracker. A different ID means a cold start; the same ID (a frontend-only reset, see [reset recovery](frontend-reset-recovery.md)) restores nothing. A document reload mid-restore cannot restore twice. Unknown versions fail closed with a notice.
- **Restore.** `planSessionRestore` (domain) routes entries; `runSessionRestore` (application) opens up to four at a time. Ordinary, epic and creator entries use exact-file Resume, so a creator entry is history only. Sessions for tasks that are now Done or Cancelled reopen from their remembered history and label, even if the task's run changed. This does not resume a worker or write task files. A session of an unfinished task whose run has since changed reopens the same way, as history. Other unfinished tasks use Kanban Resume, retaining eligibility, Stop/Pause and live-worker checks. Restored tabs open in the background: selection, focus and the visible cockpit panel do not change, and existing automatic grouping applies.
- **Continue.** Finished task sessions and idle entries never receive input on reopen. Other entries last seen `running` receive one `Continue from where you left off.` after history is ready and only when [`deriveResumeContinueDecision`](../src/shared/piResumeContinue.ts) allows it (the same awaits-operator-input suppression as Kanban Resume). Manual Kanban Resume is unchanged.
- **Skips.** A missing file, an already-open or owned history, a missing or ineligible task, another workspace's entry or a malformed entry does not block other entries. Only the current tracker can settle skipped paths and show the dismissible summary, which omits already-open histories and names up to three entries with their reasons. Each outcome is traced through `tracePerformance("sessionRestore")`.
- **Setting off.** Nothing is restored or continued and the record is removed. Switching it on later restores nothing until the next cold start.

## Preference sampling compatibility

The ordinary shell render captures the defaults for its launch/restore callbacks; in-panel switch captures them at the selection gesture. Guided and worker defaults are sampled at the existing per-field configuration boundaries. Guided thinking warning labels use only explicit model
overrides; ordinary labels may include the saved default. These differences are
intentional compatibility, not a generic all-purpose launcher abstraction.

## Approved cancellation correction

Closing a tab or disposing the provider cancels the frontend launch lifetime (operator-approved): checks after each awaited start, name, preference, readiness and history step suppress later requests and publication, so a late successful startup cannot resurrect a closed tab, re-register its cockpit or send configuration RPCs. Listener readiness cannot revive a cancelled lifetime. This suppresses frontend follow-ups only; it does not cancel or roll back admitted native work.

## Improvement intake and historical review

Compiled guided-create Markdown, its TypeScript fallback/category guidance and both
Cockpit widget-analysis and selected-entry proposal prompts follow the bundled task skill’s
[improvement routing](../src-tauri/harness-skills/.agents/skills/task/task-create.md#where-improvements-belong)
by change type and source availability. Warranted tickets use ordinary finalized Not started intake;
report-only findings do not publish anything. Evidence qualification, bounded duplicates/grouping
and normal clarification remain intact.
The selected-entry wrench still requires conversational approval before delegation
and never adopts the source task. It can prepare implementation, a precise plan,
or both through the [prepared-change route](../src-tauri/harness-skills/.agents/skills/task/task-create.md#prepared-change-bookkeeping-delivery)
after the operator confirms that choice. Both Cockpit wrenches start
in the background: the current view, selected session, Cockpit panel and focus stay put.
The toolbar shows a labelled background start until the session connects or startup ends without
connecting. The new session is available in Sidebar AI Sessions; no launch notice is shown.
Indicators provides five list-header wrenches instead of a global General/Friction toolbar
action. Each opens
a fresh widget-named workspace-scoped ordinary session with null shell context and
no source transcript resume. It snapshots complete threshold-qualified target evidence
after model/thinking confirmation and template IO, revalidating workspace, registered
source/RPC, task and raw path on both sides of that IO; normal live appends are
included without silently retargeting. The initiating click opens only confirmation;
Cancel/unmount discards that intent and a fresh dialog resets per-launch choices. Other widgets supply
counts only, not a Friction backlog. Empty own lists disable their actions; taskless
sources remain supported. On Resume, the exact initial widget-analysis role and
historical optimization-analysis role (including compact initial prompts) exclude
heuristic source-task adoption, including artifact-read activity; explicit task facts
still take precedence. Native admission and the separate Friction proposal approval
contract are unchanged. Native task/transcript admission remains unchanged,
so genuine competing executors still refuse while idle sources retain ownership.
Both wrench owners delegate
new tickets to dedicated guided creators, retaining normal complete-contract formation; no new persisted Proposed stage or
layer/cost ceremony is introduced. Qualitative guidance points to bundled
`task/task-create.md` and `documentation`, not duplicated tables in each consumer.

The [Files Storage wrench](workspace-browsing.md#files-storage-estimates) also opens a confirmed workspace-level session with null shell context. Its initial role excludes heuristic task adoption on Resume; explicit task facts retain precedence.

Existing Proposed review launch/identity/cancellation code remains solely for legacy
inspection/recovery under saved gates; retirement never approves/finalizes/starts
those records. UI and native Start/Resume/dispatcher denial remain independent.

## Screenshot intake

Create task accepts clipboard PNG, JPEG, GIF and WebP images (up to eight,
nonempty and at most 50 MiB each), with or without written text. Supported-image
paste suppresses all accompanying clipboard text (paths and prose), without replacing
already typed draft text. Text-only paste remains native. Unsupported images and preparation failures
block Proceed until removed; clipboard names are display data, not destinations.
The dialog owns previews and temporary originals, clearing them on cancellation,
mode/workspace change or unmount. Pending completions cannot enter a new workspace.

Explicit Proceed stages independent native copies on the newly started creator
session before preferences, consent or prompt transport. A duplicate preparation
request is refused. Staging failure closes only that newly owned session; uncertain
send/close returns its identity and disables duplicate launch. Composer cleanup
cannot remove session copies; closing the creator removes those copies, not retained
task scratch. Existing opt-in autostart behavior is unchanged.

Native storage resolves the selected OS temporary base (including launch-controlled
TMPDIR aliases) before establishing the fixed app-owned child with no-follow,
current-user ownership and non-group/other-writable checks. Generated originals and
session copies expose canonical component-safe paths; descriptor-relative exclusive
writes, reads and cleanup cannot be redirected by an app-root substitution. This
trust applies only to native base selection, never to arbitrary manifest paths.
Both prompt render paths use the manifest literally, without model-side normalization
or a standard OS-alias exception questionnaire. Unexpected unsafe sources still block
readiness under the unchanged strict retention rules. No historical path migration
is performed; old alias-containing source strings are not normalized into admission.

Both prompt render paths attach the staged images and direct the creator to
[`task-scratch import-input-images`](cli/storage.md#categorized-task-scratch)
for each new ticket, without an alternate storage path. The creator inspects the
retained copies and keeps interpretation, verification and resolving links in
checklist Notes and the spec (plan if exempt). Failed imports and broken links block
readiness and opted-in handoff. Submitted images are local-only: disclose that their
links can break after [evidence expiry](task-scratch.md#explicit-recovery-and-disposable-categories)
and never commit, upload or use them as smoke proof. This is a creator instruction
contract, not a native guarantee of compliance or session temp-file recovery.
