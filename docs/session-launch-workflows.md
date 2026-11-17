# Session launch workflows

T0992 owns frontend ordinary launch/close/resume coordination and guided Create
launch, not native admission/process ownership, Kanban execution, or transcript/auth.

Background creator delegation (T1443): [public input, lifetime and authority](task-create-session.md). `useCreatorRequests` reconciles native facts through the existing guided thunk without landing navigation or a success readiness notification; the user selects the registered creator in Sidebar AI Sessions. Manual Create remains foreground. Request defaults ignore the remembered autostart Boolean.

## Public contracts and single owners

- `features/session-launch/application/index.ts` exposes ordinary/guided workflows,
  provider-owned launch lifetimes, close sequencing and preference precedence.
  Application/domain imports are framework-free and dependency-checked, including
  type imports. Capabilities express session outcomes, not stores or React setters.
- `features/session-launch/hooks/usePiSessionShell.ts` retains the public React
  context. `openPiSession` still returns the new ID synchronously (or null without
  a workspace). The provider owns pending tabs, draft identity, selection/focus and
  portal placement; it does not recreate the portal or introduce persisted state.
- `features/session-launch/hooks/useEditorPiSessionLaunchActions.ts` and `ui/`
  own intake/mode gestures, cancellation, local Check/harness-sync repair and epic
  launch adapters. Cancelling intake starts nothing. Remote CI Repair no longer
  enters ordinary launch: app-level `EditorKanban` composes its deterministic owning
  task publication with normal Kanban Start; see [repair ownership](monitoring-workflows.md#explicit-remote-ci-repair-t1250).
- `domain/shellModel.ts` owns tab merge/selection/close policy. Naming transactions
  live in `adapters/sessionNaming.ts`, retaining native mutation serialization and
  confirmed-name authority; no new display-name state is introduced.
- `application/modelPreference.ts` and `thinkingPreference.ts` own preference
  decisions using explicit capability arguments. `adapters/defaultModel.ts` and
  `defaultThinking.ts` supply the existing typed RPC defaults and legacy settings
  fallback. The outer feature entrypoint composes those policies for launch.
- Native GUI process startup appends the compiled shared questionnaire clarification
  guidance alongside the existing skill context, including idle and resumed processes.
  It is system context, not another initial user message; live processes are not retrofitted.
- `prompts/` owns guided/epic/repair builders. Guided assembly and validation are
  separate from native template loading: preparation captures the clock and validates
  before IO; the builder loads once and renders the original bytes. Guided input
  formatting owns only supplied data; direct and compiled layouts own the hierarchy
  and share local contract-block composition. Readiness includes unconditional chain
  declaration and Start configuration; image retention and captured-opt-in handoff
  remain independent conditional tails. Categories and launch semantics are unchanged.

Known epic grouping (T1680) and display type (T1714: epic/creator/task/other) are
optional native display metadata, independent of the Pi-owned name and transient
launch authority. Native context changes and correlated saved
identity observations publish a bounded, atomic sidecar bound to canonical workspace,
transcript/header and file inode. Identity-changing commands revoke inherited capture;
old writers cannot replace newer associations. Selected Resume reads that exact file's
companion before startup, validates workspace/catalog membership and projects it through
the existing placement/interaction holds. Known types are captured at ordinary/epic,
guided and task Start seams through a display-only option, never a Start claim.
Selected Resume's unknown type is absence, not an instruction to overwrite a known
type with ordinary. Current task/context controls association as before; a different
runtime history or workspace discards the saved fallback. Saved types do not override
explicit launch identity or supply task assignment, shell context, automatic naming,
navigation, creator publication or execution permission. Missing metadata is compatible
absence; unusable metadata is diagnosed without blocking history Resume or rewriting
transcripts. Existing bounded canonical Epic assistant name recognition is retained;
there is no guessing/backfill for arbitrary old names. Durable type takes precedence
over this legacy cosmetic-name recognition, so renaming an ordinary session to a
canonical-looking label cannot promote it or rewrite its type. Epic-only v1 remains
group-only.
The v2 companion uses the same exact identity/key and generation fence. New readers
accept v1; absent fields preserve prior facts on an eligible update. Old strict v1
readers/writers refuse v2, so rollback loses display recovery but cannot erase newer
facts through that writer. This is not mixed-version display interoperability or a
bulk migration; malformed/unsupported records remain untouched.

Thin Redux thunks remain adapters at their current paths. Selected resume history
loading retains its existing cockpit inference/artifact/diff owners; launch awaits
it through a capability rather than importing Redux into the workflow. Selected
history publishes recorded activity/diffs before awaiting inferred-task artifact IO,
so pending task reads cannot withhold valid historical edits. A cancelled launch
rejects late history publication; activation keeps its own originating-session guards
and error propagation. Event listener readiness still comes from T0991's real event
subscription through the panel callback.

T1019 tightens cross-owner admission without changing these internal APIs. Application
workflows, the preference-composition index, presentation parts, guided thunk and
feature-local intake helpers have only owning-feature/test callers and are no longer
public imports. Existing naming/preference adapters, context/provider, shell status
projection and shell-facing UI/hooks remain public for actual consumers. The
[public contract inventory](frontend-public-contracts.md) records every retained
consumer class; no facade or new provider lifetime is introduced.

Harness-sync and local Check direct/workspace builders share their diagnostic
projection. The [repair diagnostic presentation contract](monitoring-workflows.md#repair-diagnostic-presentation-t1485)
owns literal-data formatting, finite UTF-16 budgets and zero/invalid knob handling;
launch confirmation, preferences, cancellation and each role's authority are unchanged.

## Callback capture lifetime (T1239)

The provider composes `useRenamePiSession` and `useOpenPiSession` from
`hooks/usePiSessionShellActions.ts`. Each hook creates its memoized callback in a
separate lexical scope with explicit inputs. Do not inline both callbacks into the
provider or combine them in one hook scope: alternating workspace and registered-tab
updates can link old render environments through cached callbacks, retaining whole
workspace summaries even in a callback that never reads them.

Rename captures only dispatch, registered tabs and the local-tab setter. Open retains
its intended render-captured workspace/preferences, readiness ref and stable React
setters, not provider-created sibling callbacks. Its Cockpit gesture dispatches stay
inside the action; the existing process-wide default-name counter is module-owned.
There is no latest-state ref, new cache, GC trigger or changed launch sampling point.
Context signatures, memoization behavior, portal/drafts, native ownership and recovery
remain unchanged. Other provider callbacks are not certified retention-free by this
bounded repair.

The editor launch hook likewise creates its six stable dialog request/cancel callbacks
in setter-only hook invocations. Its mounted-ref effect and cleanup have their own
scope, separate from catalog-bearing launch callbacks. Keep these boundaries when
changing dialog wiring: a callback need not read a catalog to retain its shared
render environment. Dialog identity, proposal-review cancellation and render-captured
launch inputs are unchanged; no latest-state indirection or GC trigger is added.
`EditorPiSessionLaunchLifetime.test.tsx` checks mounted callbacks and the actual
installed cleanup (using pinned React 19 effect storage), plus request/cancel behavior
across catalog replacements. Existing EditorArea stories cover launch and cancellation.

`PiSessionCallbackCapture.test.tsx` inspects actual callbacks in its own Node/V8 worker
after alternating updates: the old provider exposes workspace/open bindings in rename
and sibling bindings in open; the isolated actions do not. It also checks independent
callback identity and confirmed-name projection. This regression uses no heap dump,
forced collection, native app or provider. Existing connected launch/resume/close
stories protect behavior. V8 lexical-scope evidence is not WebKit physical-reclamation,
whole-heap dominance or overnight termination-prevention proof.

## Behavior matrix

| Flow                              | Preserved sequencing and outcome                                                                                                                                                                                                                                                                                                       |
| --------------------------------- | -------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Ordinary                          | Pending tab/selection synchronously; native start → name acknowledgment → model → thinking → initial-prompt fact → registration/live selection/warnings/focus → prompt transport.                                                                                                                                                      |
| Guided                            | Prepare prompt → connecting/start → opt-in native consent → name acknowledgment → best-effort provenance → preferences → initial-prompt fact → registration/landing/running → prompt transport → warnings.                                                                                                                             |
| Resume picker                     | Skip fresh preferences; wait for response-listener readiness before listing. Await exact-file switch, saved-setting restoration and history before enabling input.                                                                                                                                                                     |
| Selected resume                   | Capture read-only saved settings before exact-file startup; restore missing/unusable preferences silently, await listener, hydrate history, then refresh state/messages. After restoration completes, refresh state/stats so guarded startup counts are recovered. No switch-origin command or initial prompt; existing name retained. |
| Close                             | Clear tab/drafts and session/cockpit/diff facts; choose remaining active session; cancel pending frontend lifetime; await native close. Native rejection still propagates.                                                                                                                                                             |
| No workspace / cancelled intake   | No new session; context returns null / intake closes without launch.                                                                                                                                                                                                                                                                   |
| Name/start failure                | Preserve existing error wording and no successful registration.                                                                                                                                                                                                                                                                        |
| Preference failure                | Nonfatal warnings and original fallback; overrides win, no extra default application.                                                                                                                                                                                                                                                  |
| Guided consent/provenance failure | Consent failure retains manual-Start warning; unavailable provenance does not block creation or acquire naming authority.                                                                                                                                                                                                              |
| Guided prompt rejection           | Existing landing and prompt facts remain; thunk records workspace failure. Prompt **facts**, not transport acknowledgment, precede navigation.                                                                                                                                                                                         |

Create task keeps planning and implementation override controls independent. Planning
uses the original preferences; optional implementation selections are captured once
with autostart consent in the live native origin before the planning prompt, then used
only by its verified background handoff. Fresh dialogs reset both selections; only
the existing autostart Boolean is remembered. Opt-out omits implementation choices.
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

Resume has no model/thinking override controls and rejects old override effects at the launch boundary. Pi restores current-branch last-effective values; the existing history reply's `savedSettings` companion distinguishes saved settings from runtime fallback before startup can append defaults. `session-interaction/application/resumePreferences.ts` retains valid choices (including `off`) and applies App defaults only where restoration is absent/unusable, model before capability-verified thinking. Its typed adapter confirms effective state and uses independent non-refreshing provider auth plus file-only catalog discovery for model fallback, without opening a picker or writing global preferences. Real file/state/transport failures and absence of any usable model remain failures. Transient per-session Redux restoration state blocks input until preferences/history finish; late disposed replies cannot unblock another session.

New AI Session Resume browses 100 histories at a time. **Load more** advances the
100-row window; **Previous** returns to earlier pages. The visible range and end/more
status describe that window, not a recent-only search cap. Search covers all local
labels/paths/header IDs and filename run IDs independently of browse pages. Changed
catalog continuations refuse with Retry to refresh. Failed page loads keep the valid
visible rows and allow Load more retry; query changes discard rows/cursors/selection.
The dialog-local `useResumePicker` owns paging/loading/error state and an imperative
one-active/one-replaceable-pending request lifetime. Debounce and stale-publication
checks accompany immediate scoped native cancellation on query/Retry/exit/close;
live session availability updates do not trigger catalog reads. Picker metadata comes
from the [durable session catalog](backend-architecture.md#persisted-pi-history-settings-attachments-and-diffs-t0984),
not a transcript-summary cache. Actual history files govern availability. Only an
absent record triggers full extraction of that session's late name, explicit clear
and unnamed fallback; atomic durable repair is reused on subsequent requests and
process restarts. Intact entries read only small records and filesystem facts, even
after large appends. Old live writers' later missing records receive the same repair,
independent of any obsolete completion marker; no startup/bulk migration runs. Displayed times/order are
filesystem modification recency, not transcript event timestamps. Pi's separately
loaded lifecycle/name extension owns production; missed writes can leave a stale name
until a later successful rename, without periodic reconciliation. Invalid existing records and genuine extraction/storage failures are reported
rather than hidden or treated as durable success. No
automatic selection or transcript writes are introduced by discovery.

New AI Session Resume retains already-open histories as disabled rows with a visible,
accessible **Already open** reason. Actual Sidebar/Cockpit tab membership joined to
current `activeSessionPath` owns availability, regardless of connection/selection or
Cockpit visibility. A local selected-resume tab retains its known target until RPC
history identity is available; current RPC identity supersedes that launch target.
Stale non-tab facts and labels never reserve files. Final-tab close restores
eligibility without refetch or automatic selection. Selection/Start and the
post-resolver handoff share exact-path eligibility; the latter rereads current
registered membership and RPC identity rather than its render snapshot. This is
frontend duplicate prevention, not an atomic cross-window/native file lock. Other
Resume surfaces and launch preference/cancellation sampling are unchanged.

Ordinary preference values are render-captured. Guided defaults are sampled at their
original await boundaries. Guided thinking warning labels use only explicit model
overrides; ordinary labels may include the saved default. These differences are
intentional compatibility, not a generic all-purpose launcher abstraction.

### Approved cancellation correction

The pre-extraction connected test proved late successful startup could resurrect a
closed tab, re-register/select its cockpit and send configuration RPCs. The operator
approved the bounded correction: close/provider disposal cancels the frontend
lifetime; checks after awaited start/name/preferences/readiness/history suppress later
requests and publication. Preference transport also checks the lifetime after model
or thinking capability reads. Listener readiness cannot revive a cancelled lifetime.

This is suppression of frontend follow-ups, **not** cancellation/rollback of already
admitted native work, process-leak proof or a native cleanup redesign. Ordinary prompt
transport failure propagation, resumed-name initialization and unrelated behavior are
not silently repaired by this extraction.

## Improvement intake and historical review (T1381)

Compiled guided-create Markdown, its TypeScript fallback/category guidance and both
Cockpit widget-analysis and selected-entry proposal prompt owners use ordinary finalized Not started intake,
including E0001 friction scans. Evidence qualification, bounded duplicates/grouping,
no-ticket outcomes, destination resolution and normal clarification remain intact.
The selected-entry wrench still requires conversational approval before delegation
and never implements the remedy or adopts the source task. Indicators provides five
list-header wrenches instead of a global General/Friction toolbar action. Each opens
a fresh widget-named workspace-scoped ordinary session with null shell context and
no source transcript resume. It snapshots complete threshold-qualified target evidence
at click time after revalidating workspace, registered source/RPC, task and raw path;
normal live appends are included without silently retargeting. Other widgets supply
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
`rh-task/task-lifecycle.md`, not duplicated tables in each consumer.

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

Both prompt render paths attach the staged images and require the creator to resolve
each canonical newly created ticket with
`pivan-harness task-scratch path <absolute-new-task-path> --category evidence --create`,
then retain independent relevant copies only in the returned evidence directory's
`input-images/`. Never construct a root or fall back to artifacts/content/OS temp
when the resolver or category is unavailable. Do not reuse
another ticket's inherited scratch context. Use exclusive safe filenames, byte/size/
SHA-256 readback, valid task-relative checklist/spec links and actual retained-image
inspection before each ticket's finalization or an opted-in handoff. Reject foreign,
symlinked or escaping paths; preserve existing files on collisions or failure.
Missing sources, failed retention, broken links or a destination that is not ignored
and untracked block readiness.

Submitted images remain local-only: never stage, commit, upload or promote them to
tracked task/epic `content/` or `.github/pr-assets`. `input-images/` is separate from
generated smoke captures in the evidence directory's `screenshots/`; submitted
evidence is not smoke or readiness proof. Verified
copies outlive composer/session cleanup and implementation handoff only until
configured evidence/default expiry through existing
[terminal task-scratch retention](task-scratch.md#automatic-terminal-task-retention).
Their relative links may then break and are not remotely viewable; keep essential
interpretation and verification in durable task text. Future submissions only;
historical content and cleanup timing are unchanged. This is a creator instruction
contract, not a native guarantee that a model obeyed it or restart recovery for
session temp files.

## Behavioral evidence and reasoning cost

Before extraction at `afe1126b`, the six specified seed suites passed (147 tests).
The approved startup-close regression failed before product edits. Existing expected
outcomes were retained; mechanical imports and the valid shell-model boundary probe
were updated to the new public location, not relaxed.

| Boundary              | Real                                                                                                                                                 | Replaced / limit                                                                          |
| --------------------- | ---------------------------------------------------------------------------------------------------------------------------------------------------- | ----------------------------------------------------------------------------------------- |
| Connected provider    | Ordinary workflow, preference policies, context/provider, tab/draft presentation and Redux reducers; launch → switch → selected resume → close story | Native RPC and event-hook readiness stand-in; not native process or persisted-state proof |
| Connected guided      | Guided workflow, actual prompt builder, naming/preference adapters, Redux and landing/failure outcomes                                               | Native template/RPC/consent capabilities; no provider execution                           |
| Direct application    | Lifetime, launch/close/guided sequencing and preference decisions                                                                                    | Deferred external capabilities/effect records; no React or store required                 |
| RPC/adapter contracts | Existing typed wrapper serialization and preference/naming suites                                                                                    | Tauri invoke/listen and RPC responses; no disk authority inferred                         |
| Dependency checks     | Real ESLint configuration, complete ownership, exact edges, inward rejection and valid controls                                                      | Synthetic import probes, including types/re-exports                                       |

Probe: explain changing launch model/thinking precedence. Previously, read the large
provider, separate guided thunk, service-coupled default helpers, context and Redux
projection. Now start at `application/preferences.ts` and its two pure preference
policies; request inputs make sampling and warning-label differences explicit. The
ordinary/guided workflows show where preferences fit without reading portal/draft,
Redux or native implementation. No consumer edit is needed for a policy-only change;
direct cases need capability data, while connected stories still guard wiring. This
is a smaller reasoning boundary, not a file-count or performance claim.

## Migration handoff

`tooling/frontend-ownership.json` is the exact inventory. Twelve old paths were removed,
with all static production/test consumers migrated. Public entries are named modules,
not permission for private application imports. Existing pure/transport/UI checks
cover relocated owners; shared thinking capability normalization is explicitly pure.
No blanket dependency or dead-code exclusions were added.

Remaining exact outer edges are attributed to successor responsibilities:

- T0993: provider presentation/interaction, questionnaires and Pi RPC state projection.
- T0995: consent/admission and Kanban launch callers.
- T0996: resume assignment/history/cockpit projections.
- T0999/T1001: repair context and Git/monitoring projections.
- T1002: preferences state/pickers; launch policies already have their own owner.
- T1003: final composition of root DTOs/store/transport/template-loading adapters.

The inventory uses T1003 for retained outer composition edges and T0993 for provider
presentation edges; inward code has no legacy exceptions. Transport services remain
in place for current external consumers. No backend/harness implementation changed.
See [feature boundaries](frontend-feature-boundaries.md) and [session event workflows](session-event-workflows.md).
