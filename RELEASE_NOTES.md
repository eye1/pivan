# Release Notes

RepoHub keeps operator-facing published release notes here. Feature branches add task-time entries as separate files under `release-notes/unreleased/`; release-cut work validates and promotes those fragments into this file so parallel tasks do not edit the same `Unreleased` block.

**Current app version:** 0.1.24
**Version source of truth:** `package.json` `version`, mirrored into `src-tauri/tauri.conf.json` and `src-tauri/Cargo.toml` and checked by `npm run version:check`.

## Unreleased

Use this section for changes that have already been promoted into the published changelog but have not shipped in a dated version yet. New feature/task branches should add fragments under `release-notes/unreleased/` instead of adding bullets here. When cutting a release, validate/copy pending fragments, move applicable bullets under `## x.y.z — YYYY-MM-DD`, update the app version metadata, delete consumed fragments, and leave empty category headings under `Unreleased`.

### Added

### Changed

### Fixed

### Removed

### Security

### Internal


## 0.1.24 — 2026-08-11

### Added

- T663 — Added a Kanban Velocity dialog that charts completed tasks by day or week, stacked by epic, with accessible details and fixed-range totals.
  - Technical: derives completion timestamps from current successful Done task evidence in workspace summaries, preferring Kanban Done transitions before trace-heading fallback.
  - Risk/Migration: additive workspace summary field only; no task-file migration required.

- T682 — Added median lead-time markers and sample-quality details to the Kanban Velocity chart so operators can compare completion volume with delivery speed in the same view.
  - Technical: uses existing full task creation timestamps and excludes date-only, missing, malformed, or inverted samples without changing completion bars.
  - Risk/Migration: no automatic timestamp migration is added; the task-time selected-workspace audit found no date-only creation values to repair.

- T689 — Added a balanced clean-code Agent Skill to new Pivan workspaces and made its read explicit before coding/refactoring or new-epic design.
  - Technical: The scaffold-owned skill emphasizes separation of concerns, changeability, behavior evidence, security, observability, reversibility, and production ownership while keeping docs-only, mechanical, and ordinary existing-epic task creation paths conditional and exempt.
  - Risk/Migration: Existing workspaces need the reviewed workspace alignment; normal operators receive the embedded baseline through a future released reinstall.

- T702 — Added a Cockpit General widget that ranks completed tool calls by elapsed duration and regrouped General so tool-call widgets sit together apart from file/read widgets.
  - Technical: preserves bounded completed-call duration metadata through activity compaction and excludes historical calls without reliable timing.
  - Risk/Migration: existing sessions without duration metadata simply omit those historical calls from the new duration widget.

- T705 — Added a delivery-engineering Agent Skill to new Pivan workspaces and made it an explicit companion to clean-code when forming new epics.
  - Technical: The scaffold-owned skill covers small-batch flow, fast delivery feedback, reproducible automation, reversible and resilient change, software-supply-chain safety, versioned operational assets, and production learning while ordinary implementation uses Agent Skill discovery.
  - Risk/Migration: Existing maintained workspaces need the linked alignment; normal operators receive the embedded baseline through a future released reinstall.

- T711 — Added a compact read-only Cockpit General status row with live Pi session status, model, thinking level, context, turns, cost, and reliable elapsed activity time.
  - Technical: shares the Pi session status snapshot with the Session tab while keeping General display-only.
  - Risk/Migration: none.

### Changed

- T756 — Cut Pivan `0.1.24` with synchronized app/package/Tauri/Cargo metadata, promoted release notes, and a streamlined release handoff.
  - Technical: promotes pending release-note fragments into the published changelog, clears consumed fragments, validates version consistency, and prepares the canonical release asset/checksum flow.
  - Risk/Migration: release signing/notarization status must still be recorded in the GitHub release body.


- T660 — Decoupled scaffold-owned workspace files from workspace-mutable prompt and plugin seeds so local skills and prompt edits can survive scaffold checks.
  - Technical: Adds an explicit scaffold ownership manifest, additive skill plugin registry validation, and selected-workspace prompt template loading for GUI-owned Pi prompts.
  - Risk/Migration: Existing workspaces must receive the new `.agents/prompts/` seeds and `.agents/skills/plugins.json` alignment before using a released runtime that fails closed on missing prompt files.

- T662 — JSONL files now open inside Pivan like JSON files when they are within the preview limit, and internal file/image previews refuse files larger than 2 MiB with an in-app error instead of loading oversized content.
  - Risk/Migration: operators can still open unsupported file types with the system default app; oversized internal previews must be opened externally or reduced below the preview limit.

- T665 — Expanded production-safe memory exports with redacted per-process and per-session summaries so high-memory multi-session reports can distinguish WebKit helpers from direct child-process cohorts without exposing prompt or transcript content.
  - Technical: adds bounded process details and per-session activity distributions to the existing `pivan.memory-diagnostic.v1` export schema.
  - Risk/Migration: none; existing export fields remain compatible and the new fields are additive.

- T669 — App Settings now offers a single confirmed Reset workspace action that forgets the remembered selection without deleting workspace files, warns that active GUI Pi sessions will end, and restarts Pivan into startup setup.
  - Technical: release builds now use only the persisted startup selection for workspace identity; `PIVAN_WORKSPACE_ROOT` remains a dev/test fallback after persisted selection.
  - Risk/Migration: production launches without a remembered workspace return to startup setup instead of falling back to environment, cwd, executable ancestry, or a default home path.

- T674 — Kanban task-run smoke prompts now require agents to inspect captured screenshots and record a concise visual analysis before claiming visual smoke evidence complete.
  - Technical: preserves screenshot path/link, non-visual not-applicable, and capture-failure fallback rules while making path/link-only evidence insufficient.
  - Risk/Migration: none.

- T675 — Kept file-search interactions responsive on large workspaces by running recursive backend traversal on a blocking-safe job boundary and ignoring stale search completions after newer, hidden, disabled, or cleared queries.
  - Technical: preserves the existing `search_workspace_files` command payload/result shape while strengthening latest-query frontend guards.
  - Risk/Migration: none.

- T677 — Made the Kanban Velocity dialog more compact and removed the redundant scroll hint while keeping the latest daily/weekly buckets visible by default.
  - Technical: Tightens the ECharts viewport/layout so Weekly shows all buckets by default and Daily shows a larger latest-focused range.
  - Risk/Migration: none.

- T679 — Starts separating task completion from task-linked remote CI hygiene by adding a backward-compatible Kanban `remoteCi` metadata contract and terminal-policy support for registered pending remote CI.
  - Technical: Existing Kanban records remain schemaVersion 1-compatible when `remoteCi` is absent; registered pending remote CI no longer counts as a terminal PR-check blocker after a PR is merged and other close gates pass.
  - Risk/Migration: none for existing tasks that are not enrolled in remote CI monitoring.

- T680 — GUI-started Pi sessions now load a Pivan-owned tool boundary guard that blocks broad home and macOS app-data/privacy-root filesystem calls before execution, while keeping normal workspace, repository, and task-worktree access available.
  - Technical: The Pi RPC launcher keeps `--no-extensions` and explicitly loads only Pivan's bundled guard.
  - Risk/Migration: Released installers or contributor rebuild/relaunch are required before existing apps receive the new runtime guard.

- T681 — Added epic slug detail to Kanban Velocity chart legend and hover details while keeping the visible legend compact.
  - Risk/Migration: none.

- T683 — Refreshed the bundled workspace scaffold guidance so new Pivan workspaces point operators to app-managed startup setup, installed `pivan-harness` workflows, root task artifacts, and external canonical repository clones instead of obsolete workspace-local setup instructions.
  - Technical: Preserves scaffold ownership roles: `AGENTS.md` and `docs/kanban-json-schema.md` remain scaffold-owned, `README.md` remains a workspace-mutable seed, and no scaffold `SETUP.md` is added.
  - Risk/Migration: Existing installed builds keep their embedded scaffold until a future released reinstall; no release is part of this task.

- T684 — Updated the Kanban Velocity dialog heading to "Velocity + Median Lead time" and removed the redundant description paragraph so both chart dimensions are visible in the title.
  - Technical: preserves chart data, controls, accessibility, and Kanban-filter-independent behavior.
  - Risk/Migration: none.

- T685 — Hardened Kanban task-run prompt and bundled task workflow guidance so agents stop waiting or repeatedly polling for registered asynchronous remote CI while preserving failed-check, review, protection, validation, and safety gates.
  - Technical: Prompt tests now pin bounded one-shot PR/check metadata guidance and the no-wait remote-CI exception.
  - Risk/Migration: Existing installed builds need a rebuilt/reinstalled app or workspace scaffold alignment before the packaged prompt/skill wording changes are visible.

- T688 — Treat sufficient local CI/build evidence as enough for eligible Kanban merge routing, leaving pending hosted remote CI to app-owned asynchronous hygiene instead of requiring Pi/operator wait loops.
  - Technical: Preserves failed-check, branch-protection refusal, selected HITL, validation, smoke, and release/deploy gates.
  - Risk/Migration: none.

- T692 — Made the Editor toolbar remote-CI indicator compact and task-aware, with active remote-CI observation idling when no task-linked requests are pending and refreshing about once per minute while work remains.
  - Technical: adds bounded tooltip task references for pending/failed/unavailable remote-CI work while keeping local harness Check separate from remote-CI hygiene.
  - Risk/Migration: none.

- T694 — Made Kanban task prompts and terminal routing treat local CI/build as the default LLM gate, with hosted checks handed to runner-owned Review/PR state unless explicit hosted-CI policy opts in.
  - Technical: `task-pr` now derives task context from canonical PR backlink bodies and fails registration skips when task context is present.
  - Risk/Migration: pending hosted-check merges remain protected by GitHub branch protection and are not bypassed.

- T695 — New AI Session Resume mode now lists recent sessions inline, requires an explicit selection, and resumes the selected history directly without opening a second picker.
  - Technical: Reuses the existing bounded Pi session-list source and shared resumed-session state loading for the inline and existing picker flows.
  - Risk/Migration: none.

- T698 — Updated the bundled workspace Bash CLI guidance so large multi-file ripgrep searches can use `rg --heading` to group results by file while keeping exact-root and output-budget safety rules.
  - Risk/Migration: Existing installed builds and workspaces receive the scaffold wording only after the updated app/scaffold baseline is installed or aligned.

- T700 — Made the New AI Session inline Resume picker more compact so recent sessions stay visible and optional overrides no longer dominate the session selection area.
  - Risk/Migration: none.

- T701 — GUI Pi RPC sessions now use a bundled pinned Pi CLI by default while still relying on an external Node runtime; npm and system Pi are no longer runtime requirements for the default GUI path.
  - Technical: `PIVAN_PI_RPC_SOURCE=system` deliberately selects the system Pi CLI for development/testing, and diagnostics report bundled Pi, system Pi, Node, and npm runtime roles.
  - Risk/Migration: install or expose Node if missing; reinstall/rebuild Pivan if the bundled Pi resource is missing.

- T703 — Kanban Velocity median lead-time labels now display rounded whole minutes instead of switching between hours and days.
  - Risk/Migration: none.

- T704 — Pruned obsolete native-questionnaire warning text from guided task-creation prompts while preserving the Pivan-rendered questionnaire protocol.
  - Risk/Migration: none.

- T706 — The installer and prerequisite setup no longer install or update a system/global Pi CLI. GUI RPC uses the bundled pinned Pi by default and does not require a system Pi install.
  - Technical: removed `npm install @earendil-works/pi-coding-agent` and `/usr/local/bin/pi` wrapper writes from `pivan_prereq_setup.sh`; preserved read-only system Pi detection and `PIVAN_PI_RPC_SOURCE=system` override; updated setup wizard copy, postinstall messaging, and docs.
  - Risk/Migration: operators who relied on the installer to make the terminal `pi` command available should install it manually with `curl -fsSL https://pi.dev/install.sh | sh`. Existing `/usr/local/bin/pi` installations are left untouched.

# Cockpit General widget thresholds

The Cockpit General tab now applies fixed thresholds to its largest/longest diagnostic widgets so only meaningful outliers qualify:

- **Longest lasting tool calls**: only tool calls lasting 5s or longer are shown.
- **Largest tool results**: only non-read tool results 2 KiB or larger with exact result-size data are shown.
- **Largest files read**: only files with 2 KiB or more of aggregate exact read bytes are shown.

Counts, totals, and top-10 labels describe qualifying rows only. When completed activity exists but all entries fall below threshold, each widget shows a clear threshold hint instead of implying no activity exists. `Skills & commands read` and `Failed tool calls` behavior is unchanged.

- T709 — Removed noisy System Pi and npm role details from the About dialog runtime diagnostics while keeping bundled Pi, external Node, active source, and startup warnings visible.
  - Risk/Migration: none.

- Changed Cockpit General `Skills & commands read` row sizes from plain text to compact size badges matching adjacent Cockpit widgets.

- T715 — Documented the local-full root-isolation contract so GUI Pi sessions keep using the canonical `npm run ci:local-full` command instead of caller-side environment-unset workarounds.
  - Technical: Current main already unsets Pivan root variables inside the local-full test and coverage stages; the new guidance routes any recurrence to source freshness or owner-specific hardening.
  - Risk/Migration: none.

- T719 — Added change-aware local CI tiers so agents can run cheap affected-domain iteration feedback and one synchronized final local profile without unrelated local coverage or domain builds.
  - Technical: `ci:local-fast` and `ci:local-full` classify committed plus local working-tree changes, route narrow frontend/Rust/harness profiles, and fail closed to the complete non-coverage profile for mixed or ambiguous changes.
  - Risk/Migration: nightly macOS validation remains the frontend and Rust coverage owner; agents should fetch/merge `origin/main` before the final local profile.

- T720 — Guided Create refactoring tasks now tell planners to read both engineering skills before scoping the ticket and carry the same preread requirement into the created task packet for later coders.
  - Risk/Migration: none.

- T721 — Made New AI Session Create task and Epic assistant intake pickers filterable so operators can search by task type, task-type ID, epic ID, or epic slug before starting a session.
  - Risk/Migration: none.

- T722 — Polished the About dialog Build and Workspace sections so build details and workspace paths follow the dialog's vertical flow instead of a side-by-side split.
  - Risk/Migration: none.

- T724 — Editor toolbar CI indicators (local and remote) no longer show a leading decorative dot before the label.
  - Technical: Removed `workspace-ci-indicator-dot` / `workspace-ci-indicator-dot--remote` markup from `WorkspaceCiIndicator` and `RemoteCiIndicator`, plus now-unused CSS. Toolbar network and harness-divergence indicator dots are unaffected.
  - Risk/Migration: none.

- T726 — Compact New AI Session Task type and Epic pickers now keep their searchable choices in a popover while the Create task form stays aligned and visible at the default window size.
  - Technical: The shared filterable picker now renders a one-row combobox with a viewport-aware non-flow listbox and coordinates Escape/outside dismissal with the parent modal while preserving a multi-line Rough idea field.
  - Risk/Migration: none.

- T727 — Hid the Editor toolbar local/workspace CI and Remote CI badges for healthy, pending, merge-pending, and unknown states so only failures, unavailable states, or explicit CI monitor errors occupy toolbar space.
  - Technical: Preserves visible failure diagnostics, local Check repair, harness/control CI navigation, Remote CI counts/tooltips, and the existing Git problem-only indicator behavior.
  - Risk/Migration: no migration required.

- T730 — Pi readiness now separates model catalog availability from local provider authentication, using Pi auth-check diagnostics without refreshing or displaying credentials.
  - Technical: automatic readiness invokes a single unambiguous `pi auth check --json --no-refresh` target and keeps provider/model/status/reason/auth-type facts secret-safe.
  - Risk/Migration: normal operators receive the change in a later released installer/reinstall; no credential migration or release publication is included.

- T732 — Pivan now verifies Pi thinking-level choices against the active model before applying App Settings defaults or per-session overrides, falling back to Pi default when capabilities are unavailable or unsupported.
  - Technical: Adds correlated `get_available_thinking_levels` RPC handling and preserves additive Pi levels such as `max` without a fixed Pivan vocabulary.
  - Risk/Migration: Existing saved thinking defaults remain stored but are skipped for incompatible models.

- T733 — Closing a completed Pivan task now automatically removes matching canonical `Blocked by:` lines from dependent tasks and moves unblocked dependents back to `Not started` when no blockers remain.
  - Technical: The finalization helper verifies and syncs every edited dependent checklist before releasing the completed task lock, and task indexes surface any remaining canonical blocker refs.
  - Risk/Migration: Existing noncanonical blocker prose is not changed; malformed dependent checklists stop finalization for manual repair.

- T734 — Added a reusable PR screenshot asset retention helper and documented the 30-day cleanup policy for committed `.github/pr-assets` review evidence.
  - Technical: The helper classifies tracked PR assets by each file's last Git commit date, dry-runs by default, requires `--execute` for deletion, and prunes empty asset directories safely.
  - Risk/Migration: Old PR screenshot links may stop resolving after the retention cleanup removes aged assets; current review evidence remains preserved until it ages out.

- T735 — Expanded New AI Session Create task so the Rough idea field starts as a usable multi-line writing area and grows within a taller bounded dialog.
  - Risk/Migration: none.

- T736 — Hid routine Pi lifecycle/status-only bookkeeping rows from the Cockpit Session transcript while keeping actionable error, abort, and recovery status messages visible.
  - Technical: preserves Pi RPC lifecycle/read-model diagnostics and filters the Session activity render plan conservatively.
  - Risk/Migration: none.

- T744 — Cockpit General now surfaces canonical Pivan task and epic file reads in the context-files widget alongside skills and commands.
  - Risk/Migration: none.

- T746 — Delayed the Editor toolbar Workspace CI problem badge until a local/workspace CI issue persists for one minute, reducing transient diagnostic noise while keeping sustained repair actions available.
  - Risk/Migration: none.

- T747 — Suppressed the routine Cockpit Session message that said Pi was quiet and checking RPC state, while keeping actual quiet-session recovery diagnostics visible.
  - Technical: quiet-run RPC reconciliation still runs and remains covered by focused ActivityFeed/Pi RPC liveness tests.
  - Risk/Migration: none.

- T749 — Pi RPC Bash tool calls now receive reusable Pivan session context so task and epic paths can be referenced with quoted `PIVAN_*` variables instead of repeated per-command shell setup.
  - Technical: roots remain exported for every Pi RPC session; task, epic, and repo/worktree facts are allowlisted and unset when unknown.
  - Risk/Migration: existing prompts and commands continue to work; agents should prefer the reusable quoted variables when available.

- T751 — Added Cockpit Session prompt-entry history navigation so Up/Down can revisit live-session prompts while preserving unsent drafts.
  - Technical: Keeps the prompt history in session-local UI memory and preserves slash-command autocomplete arrow handling.
  - Risk/Migration: none.

### Fixed

- T162 — Fixed local harness Kanban validation so transition history with known `phase`, `evidence`, and `nextAction` metadata no longer fails local Check by itself.
  - Technical: Python schema validation now matches the app's first-class transition metadata while still rejecting unknown transition fields and unsafe lock/terminal states.
  - Risk/Migration: existing task state with this metadata is compatible; unrelated blocked locks still require normal task-state cleanup.

- T562 — Fixed the embedded workspace scaffold so newly created workspaces seed a canonical completed example task and pass current harness index validation.
  - Technical: Renames the seed task to example wording, moves task state to root-level artifacts including an example tech spec, and guards against stale table/terminology regressions.
  - Risk/Migration: affects newly scaffolded workspaces after the updated app ships; existing workspaces are not migrated automatically.

- T661 — Remembered valid workspaces now bypass first-run selection controls on startup while readiness checks continue to gate entry truthfully.
  - Technical: selected-workspace writes are acknowledged before runtime success, and remembered startup renders a readiness-only workspace state instead of select/clone/create controls.
  - Risk/Migration: none.

- T666 — Added build/install source identity evidence so local rebuilds can distinguish current unreleased source from stale installed Pivan bundles even when the app version has not changed.
  - Technical: production builds now inject the git commit into About diagnostics, install/build scripts print the dirty/clean source identity plus explicit smoke/identity follow-up commands, and explicit production smoke bridge launches can run alongside an active operator app without killing it.
  - Risk/Migration: no data migration; contributors should use the printed identity and `scripts/prod_app_identity.sh --app <path>` when validating locally rebuilt apps.

- T668 — Fixed the Kanban Velocity dialog so rendered chart data stays visible and discoverably scrollable, with chart bars aligned consistently above their date labels.
  - Risk/Migration: none.

- T672 — Fixed the Kanban Velocity chart so opening the dialog or switching ranges shows the latest daily/weekly buckets by default.
  - Technical: Replaced the bespoke overflowing bar grid with an Apache ECharts stacked-bar viewport that defaults to the trailing bucket range while preserving accessible textual bucket details.
  - Risk/Migration: Adds Apache ECharts as a frontend dependency; no data migration required.

- T678 — Remembered-workspace relaunches with startup readiness blockers now say Pivan is opening the saved workspace instead of presenting the flow as first-run setup.
  - Technical: keeps manual workspace choose/recheck/use controls hidden for valid persisted roots while strict readiness blockers remain visible and retryable.
  - Risk/Migration: none.

- T686 — Remote CI hygiene for completed Kanban tasks now treats post-merge main/base CI as the durable signal and drops stale feature-branch requests after merge.
  - Technical: base request registration and observation cleanup supersede matching feature requests while preserving main-run history for operator diagnostics.
  - Risk/Migration: existing stale feature requests converge through the remote-CI observer without manual task metadata edits.

- T687 — Fixed Kanban cards so valid remote-CI metadata no longer creates a misleading metadata-warning badge.
  - Technical: the Rust backend parser now recognizes and validates the optional `remoteCi` domain used by task-linked CI history.
  - Risk/Migration: none.

- T690 — Made the local-full validation profile deterministic when launched from GUI Pi sessions by isolating test stages from ambient Pivan root environment variables.
  - Technical: Frontend, portable harness, Rust test, and Rust coverage stages now run without inherited Pivan root overrides while dedicated fixture override tests remain covered.
  - Risk/Migration: none.

- T691 — Preserved the remembered workspace selection across unified macOS installer updates, so a valid selected workspace is reused after reinstall/update instead of forcing startup setup to choose it again.
  - Technical: Resolves app-support state from the current macOS account when installer-adjacent launch environments expose the root home, while keeping invalid/stale workspace recovery and explicit reset behavior unchanged.
  - Risk/Migration: none.

- T693 — Isolated create-epic integration-test subprocesses from ambient Pivan workspace roots so GUI-launched validation cannot publish fixture epics into the selected workspace.
  - Technical: subprocess helpers now scrub inherited Pivan root variables while preserving explicit Git identity and HOME overrides.
  - Risk/Migration: no production create-epic behavior change; normal operators receive the safer test harness after a rebuild/reinstall or release.

- T696 — Fixed Cockpit General failed tool-call cards so expanded Input shows the original command when available instead of duplicating boundary error results.
  - Technical: recovers matching streaming tool-call input for General failed calls and largest tool-result cards when a full tool-use entry is unavailable.
  - Risk/Migration: none.

- T697 — Fixed the Cockpit AI Trace selected-tool Result panel so oversized tool output scrolls locally while surrounding controls remain visible.
  - Technical: Adds a Result-scoped scroll boundary shared by plain-text and file-backed result renderers.
  - Risk/Migration: none.

- T699 — Fixed Pivan's Pi tool boundary guard so helper commands that quote exact app-owned repository or worktree paths under Application Support are no longer blocked as broad Library access.
  - Technical: Bash path extraction now preserves known macOS spaced path segments before fallback token scanning while keeping broad privacy-root blocks intact.
  - Risk/Migration: none.

- T708 — Hardened Pivan task validation so Done-lane Kanban state is no longer treated as clean when the canonical checklist still reports incomplete progress.
  - Technical: Checklist verification now requires `✅ Done` tasks to be 100%, and harness/Kanban terminal helpers reject persisted Done-lane state unless checklist status and progress match.
  - Risk/Migration: Previously persisted mismatched Done-lane tasks must be repaired or finalized before validation will pass.

- T710 — Fixed Cockpit General thresholded widgets so totals and shown-of-total denominators count all eligible records while the visible top lists remain threshold-filtered.
  - Technical: Largest tool-result and file-read total badges now sum exact records before threshold filtering, including below-threshold-only sessions.
  - Risk/Migration: none.

- T714 — Restored Cockpit Session message-entry recall so pressing Up on an empty entry brings back the most recently sent message for edit and resend.
  - Technical: Handles empty-entry recall before stale slash-command autocomplete state can consume the ArrowUp key.
  - Risk/Migration: none.

- T716 — Cockpit General tool-call rows now recover retained compacted bash command details so summaries and expanded Input sections show the command instead of the generic `shell command` fallback when bounded evidence exists.
  - Technical: General derivation now prefers full tool-use input, then streaming args, then compacted bounded input detail while preserving result-size and duration ranking.
  - Risk/Migration: none.

- T717 — Reduced Pivan tool-boundary false positives so bounded `rg`/`grep` commands against exact repository paths can search for repository-root examples without being blocked.
  - Technical: Standard Pivan repositories-root default expressions are allowed only when they target a concrete repository child; parent roots and broad macOS privacy roots still fail closed.
  - Risk/Migration: none.

- T725 — Fixed new `pivan-harness create-task-stub` checklists so their epic breadcrumb links resolve to the owning epic index without manual repair.
  - Technical: the generated root checklist link is now computed relative to the task folder and covered by portable harness regression tests.
  - Risk/Migration: affects future task stubs only; historical checklists are not rewritten.

- T728 — Upgraded the bundled Pi RPC runtime to 0.84.1 and aligned Pivan's streaming lifecycle with Pi settlement events so retries, tool failures, tool-output progress, and final Idle state remain truthful.
  - Technical: `agent_settled` now owns normal run settlement; `agent_end`, message completion, compaction, retry, and queue progress stay non-terminal while bounded live tool-output updates replace cumulative previews.
  - Risk/Migration: GUI AI sessions require external Node.js 22.19.0 or newer; normal operators receive the bundled runtime update through a later released installer/reinstall.

- T729 — Reduced compact Pi activity memory pressure by unmounting hydrated original-entry DOM when collapsed rows are closed while preserving on-demand Expand original behavior.
  - Technical: Compact activity rows now lazy-attach hydration bodies through the existing details unmount pattern.
  - Risk/Migration: none.

- T731 — Prevented stale pending GitHub check snapshots from blocking terminal task close when matching task-linked remote CI history already recorded the merged feature run as successful.
  - Technical: Terminal verification now reconciles pending check run IDs against successful `remoteCi.runHistory` provenance while preserving failed-check, explicit hosted-CI, HITL, and open-PR gates.
  - Risk/Migration: normal operators receive the packaged harness fix in a future rebuilt/reinstalled Pivan app.

- T737 — Improved dark-theme readability for Kanban Velocity analytics summary text, chart axes, and adjacent dialog surfaces.
  - Risk/Migration: none.

- T738 — Made Pi Markdown file references render as consistent clickable links in Cockpit Session and AI Trace.
  - Technical: shared lightweight Pi Markdown now recognizes conservative workspace-relative file references while preserving code spans, fenced code blocks, explicit Markdown links, and raw URLs.
  - Risk/Migration: none.

- T739 — Fixed the scaffolded task workflow link to the canonical checklist schema so agents can resolve it without an avoidable lookup failure.

- T740 — Fixed Cockpit Session transcripts so sending a follow-up prompt keeps the previous assistant response intact and shows the prompt only once.
  - Technical: User-role Pi RPC `message_end` events no longer reconcile assistant activity, and assistant finalization is bounded to the current turn.
  - Risk/Migration: none.

- T741 — Suppressed routine `Pi is still active` liveness rows from the Cockpit Session activity feed while preserving actionable recovery diagnostics and running-state reconciliation.
  - Risk/Migration: none.

- T742 — Made generated Pi Markdown file references clickable only when the active task context has a known target path.
  - Technical: Unknown or ambiguous bare file-shaped tokens remain inert while explicit Markdown links and raw URLs keep their existing behavior.
  - Risk/Migration: none.

- T743 — Remote CI hygiene now clears a stale cancelled-run failure when a later same-branch CI run succeeds and proves it includes the task changes.
  - Technical: Extends task-linked remote-CI observation to accept proven feature-branch coverage for successful runs while retaining conservative failure/unavailable states when coverage cannot be verified.
  - Risk/Migration: none.

- T745 — Fixed Remote CI hygiene so path-filtered successful main runs can clear stale failed base-run badges when they cover the required merge SHA.
  - Technical: Missing required job names are tolerated only for successful non-exact covering base runs; returned failed or pending required jobs and unproven compare coverage remain actionable.
  - Risk/Migration: Operators receive the corrected observer behavior after a rebuild/reinstall or release that includes this fragment.

- T748 — Fixed Cockpit Session compact history rows so supported older entries hydrate original content from the durable Pi session file on demand instead of showing unavailable when recovery is possible.
  - Technical: Collapsing a hydrated compact row releases the full hydrated payload and reopens by rehydrating from the session file.
  - Risk/Migration: none.

- T750 — Fixed guided Create task Cockpit assignment for recent safe workspace-variable helper command shapes, including the T749-era `set -e` and `$workspace`/`$epic` stub publication forms.
  - Technical: expands only validated workspace and epic shell variables that resolve to the selected workspace before accepting pushed `create-task-stub --json` evidence.
  - Risk/Migration: none.

- T752 — Fixed Kanban close-ready task routing so dispatcher-managed runs hand off merged, validated evidence to the finalizer without pre-marking checklist Done/100 or Kanban Done/Complete.
  - Technical: Scheduler and transition helpers now use Review/PR + Done evidence pending as the single pre-final close-ready shape; `pivan-harness task-finalize` remains the owner of terminal Done/Complete mutations.
  - Risk/Migration: contributors need a rebuilt/reinstalled app or harness package to receive the packaged runtime and scaffold prompt update.

- T753 — Pivan now recovers a valid remembered workspace from the legacy RepoHub app-support path during package reinstall/update startup, so operators are not asked to select the same workspace again after moving to `Install Pivan.pkg`.
  - Technical: backfills only the selected-workspace `workspace.json` into the current Pivan app-support directory after marker-validating the legacy workspace root.
  - Risk/Migration: malformed/current Pivan state and stale legacy paths still route to setup instead of silently choosing a workspace.

- T754 — Kept Kanban terminal close from stopping solely on pending hosted CI when a merged task PR already has sufficient local validation, smoke, release-note evidence, and task-linked asynchronous remote-CI provenance.
  - Technical: Terminal verifier/finalizer routing now recognizes registered task-pr transition evidence and pending remote-CI history while preserving failed, unregistered, explicit hosted-CI, HITL, open-PR, and incomplete-local-evidence gates.
  - Risk/Migration: none.

### Removed

- T670 — Removed the redundant Pi readiness panel from App Settings while preserving startup, setup-wizard, and About readiness diagnostics.
  - Risk/Migration: none.

- T673 — Removed the GitHub repo, Latest release, Overview doc, and Workspace folder buttons from the About dialog Links section. Release notes remain available from the About dialog.
  - Technical: Removed unused `openUrl` import and URL constants from `AboutDialog`; updated focused tests to verify removed-button absence and preserved Release notes behavior.
  - Risk/Migration: none.

### Internal

- T718 — Added a local-full regression guard that proves Pivan workspace, repositories, and worktree root variables are stripped before isolated validation children run.
  - Technical: exercises the local-full root-isolation helper under test-owned sentinel roots.
  - Risk/Migration: none.


## 0.1.23 — 2026-07-21

### Added

- T632 — Added a production-safe memory diagnostic export that operators can copy from About Diagnostics or fetch from the capture-only bridge when a high-memory `pivan://localhost` run needs bounded evidence without restarting.
  - Technical: the export includes build/origin identity, memory RSS and physical-footprint buckets, WebKit helper and Pi child buckets, DOM/session/activity counters, and redacted UI-profiler summary data.
  - Risk/Migration: none; production capture-only bridge remains limited to read-only diagnostics and self-snapshot capture.

- T645 — Added a conditional Cockpit Tech Spec tab for live tasks that include a readable `tech-spec.md` artifact.
  - Technical: Loads and refreshes the optional artifact with the existing Cockpit task-artifact state flow.
  - Risk/Migration: none.

- T653 — Added a conditional **Tech Spec** button to Kanban task Details and Cockpit Details so operators can open a task's root `tech-spec.md` from the existing Task files shortcuts section without navigating away from the detail view.
  - Technical: Scans root `tech-spec.md` presence during workspace summary and renders the button only when the file exists; absent tasks keep the unchanged button set.
  - Risk/Migration: none.

### Changed

- T659 — Cut Pivan `0.1.23` with synchronized app/package/Tauri/Cargo metadata, promoted release notes, and a streamlined release handoff.
  - Technical: promotes pending release-note fragments into the published changelog, clears consumed fragments, validates version consistency, and prepares the canonical release asset/checksum flow.
  - Risk/Migration: release signing/notarization status must still be recorded in the GitHub release body.


- T633 — Clarified the guided task-creation prompt so explicit operator overrides win for Pivan-authored prompt, skill, command, and workspace-process guidance while preserving real system/tool/safety blockers.
  - Risk/Migration: none.

- T636 — Guided Create now asks planners to produce a concise `tech-spec.md` execution packet for repo-changing implementation tasks, while fresh workspace scaffold guidance teaches coders to use checklist plus tech spec as the primary implementation context.
  - Technical: Non-applicable docs/research/mechanical tasks record an explicit no-spec reason, and packaged `rh-task` guidance now permits bounded evidence-based technical deviations without changing scope, acceptance, policy, or safety gates.
  - Risk/Migration: Existing tasks without a technical spec continue to use the prior checklist/plan/trace activation path.

- T637 — Removed Pivan task-version routing so the GUI and bundled harness read task artifacts directly from each task folder.
  - Technical: Task scanning, Cockpit/Kanban artifact loading, task creation/progress/finalization helpers, and validation now use root `checklist.md`, `plan.md`, `trace.md`, and optional `kanban.json`/`friction.md` paths.
  - Risk/Migration: Existing workspace task folders must be migrated once so obsolete `vN/` state folders are archived or removed before using the new runtime.

- T638 / PR #515 — Nightly macOS validation now uses a Linux preflight to skip unchanged scheduled runs before allocating a macOS runner while preserving manual, fail-open, and retry behavior.
  - Technical: qualifies scheduled-run history lookup with the repository and gates the macOS Tauri/coverage job through preflight outputs.
  - Risk/Migration: none.

- T639 — GUI-started Pi RPC sessions now disable user-installed Pi extension discovery so stale global plugins do not affect normal Pivan sessions.
  - Technical: the native launch path adds Pi's supported `--no-extensions` flag while preserving session resume routing and built-in Pivan features.
  - Risk/Migration: none.

- T641 — Cleaned Pivan task indexes and root checklist navigation so task rows have one checklist link and root task headers no longer show stale `vN plan`/`vN trace` labels.
  - Technical: Updates harness sync/audit/repair behavior, checklist validation, and Kanban Done row-sync identity handling for root task-state layouts.
  - Risk/Migration: Existing workspace INDEX rows and root checklist headers are mechanically repaired; no operator action required.

- T643 — Clarified the scaffold-owned workspace development flow so Pivan source scaffold changes happen before selected-workspace alignment PRs.
  - Technical: Adds source-first/workspace-second guidance to the repo-local agent workflow and quickstart docs.
  - Risk/Migration: No install action is required for this docs-only workflow guidance; future scaffold/runtime changes should state whether a local rebuild or released installer is needed.

- T644 — Removed live `km-repo-tasks` workspace naming from Pivan setup, launch, readiness, docs, and packaged helper paths; `PIVAN_WORKSPACE_ROOT` and `pivan-workspace` are now the canonical workspace-root variable and default placeholder.
  - Risk/Migration: Operators using the old `KM_REPO_TASKS_ROOT` environment variable must switch to `PIVAN_WORKSPACE_ROOT` or select/create a workspace in the app.

- T649 — Renamed the Kanban Coding lane presentation to Implementation across the board, task-run prompts, helper diagnostics, and packaged scaffold guidance while preserving existing `currentLane: "Coding"` metadata compatibility.
  - Risk/Migration: no task metadata migration is required; contributors need a rebuilt/reinstalled app or harness package to see packaged runtime and scaffold wording updates.

- T652 — Kanban cards now use a neutral emphasized left edge for every state and show running tasks with an explicit `running` badge alongside the existing blocked and QA failed badges.
  - Risk/Migration: none.

- T655 — Strengthened the local full CI and PR handoff workflow so normal source tasks catch routine push-CI failures locally and publish the reviewed branch once before opening the PR.
  - Technical: adds deterministic JavaScript formatting, Node/build/test, knip, release-note, and portable harness parity gates to `npm run ci:local-full` before expensive Rust/coverage/app-build checks.
  - Risk/Migration: contributors should run the stricter local full profile for build-impacting changes; every post-push content change still requires normal feature CI.

- T657 — Cockpit Session Initial prompt cards now render the prompt body as Markdown using the existing Pi panel console-style renderer while preserving exact Copy prompt behavior and T616 collapse policy.
  - Risk/Migration: none.

- T658 — `npm run ci:local-full` now runs Node push checks before expensive Rust stages, matching the GitHub push CI gate so formatting/lint/build failures surface locally before PR handoff.
  - Technical: the local full profile now runs cacheless `format:js`, `lint`, `build`, and `npx knip --production` after `npm ci` and version check.
  - Risk/Migration: none. Agents running `npm run ci:local-full` should now see faster format/lint/build/knip errors before the expensive Rust/coverage stages.

### Fixed

- T640 — Kept actionable local harness Check failures visible in the editor toolbar even when generated-progress repair text appears earlier in the diagnostic.
  - Technical: prioritizes root-layout/runtime-skew failure signatures over recoverable generated-progress noise in local Check classification.
  - Risk/Migration: none.

- T642 — Updated the bundled workspace scaffold guidance to the root task-artifact contract so startup template-drift checks no longer suggest copying stale `vN` task-state instructions into selected workspaces.

- T646 — Made Kanban and Cockpit Details surface repository PR/review/CI evidence in a dedicated section for completed multi-repo tasks.
  - Technical: Reuses canonical `kanban.json` `repositories[].pullRequests[]` metadata and preserves recorded `ci: "none"` values distinctly from missing CI.
  - Risk/Migration: none.

- T647 — Restored Kanban **Resume task run** availability for blocked dispatcher tasks whose recorded Pi session has ended and whose exact local session file is available.
  - Technical: Kanban surfaces now classify live Pi RPC sessions from active session status instead of every registered Pi tab, preserving the existing exact-path and live-session safety gates.
  - Risk/Migration: none.

- T648 — Preserved pending Pi questionnaire choices, Other text, confirmation comments, and submitted state while switching tabs or Pi sessions until the questionnaire is collapsed.
  - Technical: Questionnaire drafts remain runtime-only and are isolated by Pi session plus questionnaire instance.
  - Risk/Migration: none.

- T650 — Pivan's native git-sync operational-state classifiers now recognize root task `tech-spec.md` files symmetrically alongside checklist, plan, trace, friction, kanban.json, and .lock artifacts. New or changed technical specifications are auto-committed and pushed through the existing direct-main operational sync path on Pi turn completion, scheduled harness cleanup, and primary checkout alignment.
  - Technical: extended the frontend `isOperationalStateSyncPath()` classifier and the Rust `is_root_task_state_path()` predicate to include `tech-spec.md`; both layers independently validate root task depth and reject nested, epic-level, and arbitrary paths.
  - Risk/Migration: existing dirty root task `tech-spec.md` files become eligible for auto-commit when a Pivan build containing this fix runs native operational cleanup. No task migration or config change is required.

- T654 — Fixed Pivan-generated epic task indexes so root-layout task tables remove the stale `Checklist` column, and checklist validation now catches visible `vN/plan` or `vN/trace` root navigation labels.
  - Technical: Keeps legacy five-column INDEX tables repairable while emitting the four-column `#`, `Slug`, `Progress`, `Status` contract.
  - Risk/Migration: Existing maintained workspaces should run the updated generated-state repair before expecting clean local harness checks.

- T656 — Fixed relaunch startup so a remembered valid workspace selection is shown as selected instead of asking the operator to choose the folder again.
  - Technical: hydrates the setup wizard's selected workspace path and validation state from persisted setup state while preserving invalid workspace recovery.
  - Risk/Migration: none.

### Removed

- T635 — Removed the experimental Pi Hypa safe-tools mode from App Settings and all new GUI-started Pi sessions; sessions now launch through the single supported plain Pi RPC path.
  - Technical: removed the frontend preference, TypeScript/Tauri launch flag, runtime package attachment, native process environment branches, and named historical tool compatibility.
  - Risk/Migration: existing browser storage keys are left inert; historical release records and retained PR screenshots remain as audit evidence.


## 0.1.22 — 2026-07-17

### Added

- T161 — Added `pivan-harness create-epic`, a canonical helper that creates remote-visible Pivan epics with schema-compatible `INDEX.md` files, README rows, optional repo catalogs, JSON output, rollback, and bounded remote-race recovery.
  - Technical: Uses UTF-8 body files for rich Markdown input and validates narrow staging before publishing to `origin/main`.
  - Risk/Migration: Workspace `rh-epic` callers should require a compatible installed harness before depending on the command, with the documented manual fallback for older installations.

### Changed

- T634 — Cut Pivan `0.1.22` with synchronized app/package/Tauri/Cargo metadata, promoted release notes, and a streamlined release handoff.
  - Technical: promotes pending release-note fragments into the published changelog, clears consumed fragments, validates version consistency, and prepares the canonical release asset/checksum flow.
  - Risk/Migration: release signing/notarization status must still be recorded in the GitHub release body.


- T602 — Improved the release helper so release managers can capture readiness, publish, and local-install evidence as structured summaries instead of scraping long build logs.
  - Technical: adds non-mutating release status, publish summary JSON, and local install verification commands while keeping tag/GitHub release publication behind explicit execution and approval gates.
  - Risk/Migration: none.

- T606 — Kanban lanes now show newer tasks first based on Created at, while keeping undated or tied cards in stable order.
  - Risk/Migration: none.

- T608 — Decoupled routine push CI from macOS runners while preserving Linux build/test guardrails, adding a required local full Tauri/coverage profile for applicable changes, and introducing change-aware nightly macOS validation.
  - Technical: source-impacting push CI now runs uninstrumented Vitest and Rust format/guardrails/clippy/build/tests on Ubuntu; macOS full Tauri build plus frontend/Rust coverage runs through the local profile and the single scheduled/manual nightly workflow.
  - Risk/Migration: contributors must run `npm run ci:local-full` for source, dependency, workflow/build/config/script, or mixed changes before PR handoff; docs/release-note/PR-asset-only changes remain exempt.

- T609 — Reduced routine source-impacting PR CI wall-clock by splitting Linux Rust validation into parallel format/guardrail, clippy, build, and test jobs while keeping push CI non-coverage and Linux-only.
  - Technical: preserves path classification, frontend checks, harness tooling, local full-profile, and nightly macOS validation contracts.
  - Risk/Migration: CI uses more parallel Linux runner jobs to recover feedback latency; no operator migration required.

- T610 — Split routine push CI's uninstrumented Vitest check into two shards so source-impacting PR feedback can finish closer to the Rust critical path without dropping frontend test coverage.
  - Technical: preserves Linux-only, non-coverage push CI while running `npm test -- --shard=1/2` and `npm test -- --shard=2/2` as separate matrix jobs.
  - Risk/Migration: none.

- T612 — Narrowed routine push CI so frontend-only, Rust-only, and harness-only changes run only their relevant heavyweight job sets while ambiguous workflow/dependency/config/script changes continue to fail closed to the full guardrail set.
  - Technical: adds a tested path classifier that emits separate Node, Rust, and harness CI gates while preserving docs/release-note-only lightweight validation.
  - Risk/Migration: workflow, dependency, config, script, and unknown path changes still run all heavyweight CI jobs to avoid hidden guardrail reduction.

- T613 — Renamed the manual session launcher dialog to “New AI Session” and moved Create task epic selection next to the Task type choice.
  - Risk/Migration: none.

- T614 — Changed the toolbar memory indicator's primary number to show backend plus frontend physical footprint, excluding WebKit helper processes and spawned Pi sessions from the main leak-relevance signal.
  - Technical: trend history, tooltip text, and accessible labels now use the same backend+frontend footprint metric while keeping RSS/helper/Pi details as concise fallback diagnostics.
  - Risk/Migration: none.

- T616 — Kept new Cockpit Session initial prompts expanded while they are recent context, then let them collapse once later activity pushes them into the backlog.
  - Technical: Reuses the ActivityFeed recent visible non-user window for initial-prompt entries while preserving summary metadata and Copy prompt access.
  - Risk/Migration: none.

- T617 — Made the local full CI profile validate the Pivan release binary and macOS app bundle without generating the raw Tauri DMG, keeping local validation non-interactive.
  - Technical: `npm run ci:local-full` now calls `./build-prod.sh --bundles app`, while default production/release packaging still uses the configured bundle targets and explicit DMG helpers.
  - Risk/Migration: contributors should use explicit packaging helpers when they need DMG or installer artifacts; local full CI no longer creates them as a side effect.

- T619 — Collapsed stale questionnaire widgets in the Cockpit Session activity feed while keeping current and recent questionnaires expanded for answering.
  - Technical: applies the existing recent visible activity backlog policy to native questionnaire fallback rows and Pivan questionnaire protocol messages.
  - Risk/Migration: none.

- T623 — Added compact agent-facing source routing for guided Create task intake, questionnaire rendering, prompt templates, and created-task association so future Pivan GUI work starts from the right owner files.
  - Technical: documents the durable owner paths in the codebase guide and links the route from the required quickstart and task-assignment event reference.
  - Risk/Migration: none.

- T627 — Guided task creation now tells planners to put proven implementation details into an explicit plan fix contract, while avoiding invented code-level details.
  - Technical: Adds prompt coverage for known target files/functions, behavior changes, accepted/rejected cases, schemas, commands, snippets, pseudocode, fixtures, and examples.
  - Risk/Migration: none.

- T628 — Added Kanban task-run prompt guidance that keeps chatty validation, CI, and log output bounded by saving full logs to artifacts and showing concise excerpts in the session.
  - Technical: The one-session dispatcher prompt now names common high-output command families and an excerpt budget so future runs preserve evidence without flooding the Pi context.
  - Risk/Migration: none.

- T631 — Hardened Epic assistant startup guidance so bounded operational or read-only requests proceed without automatic task creation, while durable work asks before creating or using a task.
  - Technical: Adds prompt-template coverage for proceed, ask-before-task, explicit task, and discovered-follow-up paths.
  - Risk/Migration: none.

### Fixed

- T603 — Synced the bundled workspace scaffold with the current `rh-gh-git` PR-helper guidance so startup/About readiness no longer reports stale template drift for canonical Pivan workspaces.
  - Technical: Updates only the scaffold copy; real workspace-template drift warnings remain enabled.
  - Risk/Migration: Existing installed builds continue to show the old warning until updated to a build containing this fix.

- T605 — Fixed guided task creation registration when the helper is run through the current workspace-scoped shell wrapper, so newly created tasks appear in Cockpit with their artifacts inspectable.
  - Technical: preserves strict workspace, task identity, and originating-session validation before assigning the created task.
  - Risk/Migration: none.

- T618 — Fixed guided Create task sessions so successful deterministic `pivan-harness create-task-stub --json` results register the created task in Cockpit even when the Pi provider reports tool-call arguments in the `arguments` field.
  - Technical: Preserves streamed `toolcall_end` arguments for backend-to-frontend tool-result correlation and adds T615 regression coverage for artifact loading.
  - Risk/Migration: none.

- T620 — Kept Cockpit General's Largest files read focused on project files by moving skill, slash-command, and AGENTS.md context reads into Skills & commands read only.
  - Technical: reuses the context-read classifier for largest-file aggregation so context reads no longer inflate exact, unavailable, or total read counts.
  - Risk/Migration: none.

- T621 — Synced the app-maintained workspace scaffold with the current Pivan workspace templates so startup template-drift diagnostics no longer warn about the current `rh-epic` skill or root `.gitignore`.
  - Technical: updates only the two reported scaffold-owned files; warning-only drift detection remains unchanged.
  - Risk/Migration: none.

- T624 — Fixed guided Create task assignment so Cockpit recognizes successful `pivan-harness create-task-stub --json` runs wrapped in safe preludes, workspace `cd` lines, simple epic variables, or `--workspace`.
  - Technical: Keeps assignment fail-closed by preserving exact workspace, epic, slug, returned task path, version, commit, and pushed-result validation.
  - Risk/Migration: none.

### Removed

- T607 — Removed the duplicated Hide completed tasks control from App Settings while keeping the Sidebar Epics completed-filter toggle and persisted preference behavior available.
  - Risk/Migration: none.

- T622 — Removed the Cockpit task header `📁 Folder` and `Reveal` buttons while keeping task metadata and raw artifact opening available.
  - Risk/Migration: Task folder and reveal affordances remain available elsewhere in the app.

- T629 — Removed the Cockpit header's raw task-artifact buttons so Checklist, Trace, Friction, and Plan stay focused on rendered task views.
  - Technical: Other task-artifact navigation surfaces remain available.
  - Risk/Migration: none.

### Internal

- T604 — Local harness checks now fail when a latest non-cancelled task checklist is missing canonical `**Created at:**` metadata, while intentionally cancelled tasks remain exempt.
  - Technical: validation runs through `pivan-harness validate-harness` so the GUI local-harness Check surfaces actionable checklist paths and repair guidance.
  - Risk/Migration: legacy non-cancelled tasks without creation metadata must be backfilled before the stricter check can pass.


## 0.1.21 — 2026-07-16

### Added

- T594 — Added a Kanban task-age filter that defaults the board to recent created tasks while keeping a Show all option for older or undated cards.
  - Technical: reads explicit created-date task metadata when present and treats absent or invalid dates as old for bounded filters.
  - Risk/Migration: older saved Kanban filter preferences safely migrate to the 7-day default.

- T596 — Added Last 1 day, Last 2 days, and Last 3 days choices to the Kanban Task age filter so operators can focus the board on short-range work while keeping the existing Last 7 days default and Show all option.
  - Risk/Migration: Existing saved preferences continue to load, and unknown values still fall back to Last 7 days.

### Changed

- T600 — Cut Pivan `0.1.21` with synchronized app/package/Tauri/Cargo metadata, promoted release notes, and a streamlined release handoff.
  - Technical: promotes pending release-note fragments into the published changelog, clears consumed fragments, validates version consistency, and prepares the canonical release asset/checksum flow.
  - Risk/Migration: release signing/notarization status must still be recorded in the GitHub release body.


- T158 — New Pivan task stubs now include canonical `Created at` metadata, and checklist verification enforces valid creation timestamps for in-progress stub expansion.
  - Technical: `pivan-harness create-task-stub` emits an RFC3339 UTC timestamp beside `Created by`; historical finalized tasks without the field remain valid.
  - Risk/Migration: no backfill required for existing finalized tasks.

- T578 — Made working-tree, Git-root, and branch-confidence context visible in both Cockpit and Kanban task Details without expanding raw diagnostics.
  - Risk/Migration: none.

- T590 — Suppressed the Editor toolbar's scary local Check warning badge for recoverable/non-actionable warning-only states while keeping actionable repair failures visible.
  - Technical: the toolbar view model now marks non-actionable local-harness classifications as hidden instead of rendering `CI ⚠`; retained diagnostics/history and strict validation semantics are unchanged.
  - Risk/Migration: none.

- T592 — Workspace scaffold documentation files are now checked as required template content, so missing or changed scaffold docs appear in workspace drift diagnostics.
  - Technical: Extends backend template-drift ownership to `docs/` scaffold files and covers fresh scaffold copy plus missing/changed docs in Rust tests.
  - Risk/Migration: Existing workspaces with locally customized scaffold docs may now see drift diagnostics for those files.

- T595 — Routed native Pi and harness git sync diagnostics into the toolbar Git indicator so retryable lock contention no longer appears as a persistent generic toast while hard git issues remain visible with the existing repair-session affordance.
  - Technical: adds git diagnostic state to the Git slice and keeps network/CI-owned failures on their existing toolbar indicators.
  - Risk/Migration: none.

### Fixed

- T156 — Local harness validation now reports terminal task-lock lifecycle cleanup as actionable warnings instead of failing unrelated checks.
  - Technical: Done task locks point to stale-lock removal, while Done evidence pending locks verify close-eligibility before suggesting terminal finalization; unsafe active or malformed locks still fail closed.
  - Risk/Migration: none.

- T574 — Fixed the first **New Pi Session → Resume existing session** action so the existing-session picker opens reliably even when no Pi tabs are already open.
  - Technical: the session-list request now waits for the target session's response listener readiness instead of relying on cold listener-registration timing.
  - Risk/Migration: none.

- T575 — Fixed guided Create Cockpit artifacts remaining on their initial stubs after Checklist, Trace, Friction, or Plan updates.
  - Technical: Pi edit/write completion refreshes the exact originating session, with a bounded watcher fallback for path-matched guided Create sessions.
  - Risk/Migration: none.

- T576 — Kept text input responsive while multiple Pi sessions stream tool calls and workspace task summaries refresh.
  - Technical: bounds intermediate tool-argument preview events, preserves the final payload, moves recursive workspace scans off the UI thread, and rejects stale scan completions.
  - Risk/Migration: none.

- T577 — Kept pending Session tool-call elapsed timers accurate after switching Cockpit views or Pi sessions and returning.
  - Technical: Pending cards derive elapsed time from one stable tool-call start timestamp across streaming updates and fully-started rendering.
  - Risk/Migration: none.

- T579 — Reduced noisy local harness Check failures by ignoring task-local scratch `kanban.json` artifacts, classifying recoverable retained local CI history patterns, and showing recoverable local-check diagnostics as warnings instead of repair-worthy failures.
  - Technical: preserves strict canonical task-state validation for terminal/finalization paths while applying the demotion only to local-check noise handling.
  - Risk/Migration: none.

- T580 — Updated the app-maintained workspace scaffold so current Pivan workspaces no longer show a stale Workspace template drift warning for canonical harness guidance or the retired optional pre-push hook.
  - Technical: `.agents` guidance remains drift-checked, while `.githooks/pre-push` is no longer treated as required template-owned workspace content.
  - Risk/Migration: none.

- T581 — Fixed Sidebar Files tree instability by replacing broad canonical repository/worktree source-file watching with low-noise repository-list and Git metadata freshness.
  - Technical: selected-workspace task artifacts remain recursively watched, while external source churn no longer enters the frontend file-watcher route lane.
  - Risk/Migration: none.

- T582 — Made Cockpit task assignment follow the active Pi session reliably when a session starts on a task, switches tasks, resumes prior work, or refreshes task artifacts.
  - Technical: Session-scoped assignment now wins over stale launch context after explicit same-session evidence, and stale artifact reads are rejected after task switches.
  - Risk/Migration: none.

- T583 — Local harness Check now treats normal active Kanban task locks and in-flight repository/PR metadata churn as recoverable warnings instead of failed CI.
  - Technical: Keeps strict terminal validation and explicit unsafe-lock failures while adding local-check-only diagnostics for active locks, active metadata drift, and stale installed-runtime noise-policy skew.
  - Risk/Migration: Operators may need to update/install the bundled Pivan harness runtime before the GUI observes the new local-check noise policy.

- T584 — Restored the compact Editor toolbar local Check repair affordance so actionable failed or unavailable local Check badges clearly open the guided repair Pi session.
  - Technical: keeps recoverable/noise local Check categories inert while shortening error-state tooltip diagnostics to status, category, action, and repair CTA copy.
  - Risk/Migration: none.

- T585 — Sidebar Epics active-only filtering now hides ongoing epics whose tasks are all done or cancelled while keeping ongoing epics with active work visible.
  - Technical: Reuses existing terminal task status semantics in the Sidebar grouping helper.
  - Risk/Migration: none.

- T586 — Fixed guided Create cockpit assignment after successful task stub publication when Pi emits the helper through a safe shell prelude or workspace-absolute epic path.
  - Technical: keeps strict guided-session provenance, workspace containment, and task identity checks before loading the created task artifacts.
  - Risk/Migration: none.

- T587 — Kept the Sidebar Files tree stable and clickable while Pi sessions stream updates.
  - Technical: memoizes the controlled ProjectTreePanel boundary and stabilizes Files-tree callbacks so unrelated parent/Pi streaming renders do not churn the react-arborist tree.
  - Risk/Migration: none.

- T588 — Reduced false-red local harness Check results for active Kanban dispatcher runs by warning on bounded in-flight repository/PR metadata while keeping terminal validation strict.
  - Technical: canonical writers still use schema-v1 repository and PR records; worktree paths, refs, SHAs, and rich CI objects remain evidence rather than durable schema fields.
  - Risk/Migration: none.

- T589 — Stopped stale Pi readiness probes from hard-blocking startup when normal Pi sessions may still be usable.
  - Technical: Bounded setup commands now close stdin, drain child output while polling, allow a longer Pi version timeout, and keep RPC model probes from blocking on stderr; startup readiness still blocks no-model/auth setup while surfacing duplicate Pi CLI, standalone RPC probe, and default-model mismatch failures as warnings.
  - Risk/Migration: none.

- T591 — Fixed guided Create sessions so Cockpit associates the creating Pi session with the exact task stub it just published and refreshes the new task artifacts.
  - Technical: recognizes current Pi RPC bash tool/result envelopes without weakening canonical stub-evidence validation.
  - Risk/Migration: none.

- T597 — Restored a safe app-owned right-click Copy action for selected text while keeping the webview Reload context menu blocked.
  - Technical: Preserves custom app context menus and reload shortcut suppression while routing selected text through Pivan's own Copy action.
  - Risk/Migration: none.

- T598 / PR #475 — Aligned the app-maintained workspace scaffold with current rh-task Kanban metadata guidance and the selected workspace Kanban schema docs so startup/About diagnostics no longer report false template drift for those files.
  - Technical: Preserves strict terminal schema validation while keeping active local Check warning-policy documentation in sync.
  - Risk/Migration: Existing workspaces may need to update their template-owned docs/schema files or install this app update before the warning disappears.

### Removed

- T593 — Removed broad reload and refresh controls that could reset the Pivan UI, leaving refresh available only for an individual open file.
  - Technical: blocks default webview reload shortcuts/context menus and removes surface-level refresh buttons from Sidebar, Kanban, Cockpit, and diff views.
  - Risk/Migration: none.

- T599 — Removed the retained `/rh-research` command document from the workspace scaffold so new workspaces advertise only `/rh-hygiene` under `.agents/commands/`.
  - Technical: Updated harness validation fixtures to require only the remaining retained command document.
  - Risk/Migration: Existing historical task artifacts may still mention `/rh-research`, but new scaffolded workspaces no longer include or require it.


## 0.1.20 — 2026-07-14

### Added

- T572 — Added `pivan-harness trace append` so agents can append validated, locally timestamped task-trace entries without manually composing headings.
  - Technical: supports repeated single-line bullets or a shell-safe canonical-bullet body file while preserving historical trace bytes.
  - Risk/Migration: workspace guidance must adopt the command only after this change ships in a normal installed Pivan release.

### Fixed

- T571 — Kept Files-tree interactions responsive during Pi and filesystem activity and made loaded Cockpit artifacts and clean tabs converge automatically to final local file content.
  - Technical: bounds and keys watcher work, rejects stale reads and legacy workspace-contained clone events, and replaces watcher ownership when the selected workspace changes.
  - Risk/Migration: no repository migration or release action; canonical Application Support repositories and worktrees remain observed.

### Changed

- T573 — Cut Pivan `0.1.20` with synchronized app/package/Tauri/Cargo metadata, promoted release notes, and a streamlined release handoff.
  - Technical: promotes pending release-note fragments into the published changelog, clears consumed fragments, validates version consistency, and prepares the canonical release asset/checksum flow.
  - Risk/Migration: release signing/notarization status must still be recorded in the GitHub release body.


## 0.1.19 — 2026-07-14

### Fixed

- T569 — Fixed unified installer `--version` package runs so temporary source version metadata is restored after both successful and failed packaging.
  - Technical: keeps collision-safe backups outside destructive staging cleanup, preserves the original failure status, and removes temporary backups after restoration.
  - Risk/Migration: none.

- T570 — Pivan worktree creation now keeps repository-specific setup out of generic guidance, and worktree audits correctly recognize registered worktrees whose primary clones live under the canonical repositories root.
  - Technical: unifies external primary-clone resolution, qualifies safe cleanup commands, and renames the Pivan repository's dependency bootstrap to `scripts/prepare_dev_checkout.sh`.
  - Risk/Migration: Pivan contributors should use the renamed development-checkout preparation command; generic repositories need no matching setup script.

### Changed

- T570 — Cut Pivan `0.1.19` with synchronized app/package/Tauri/Cargo metadata, promoted release notes, and a streamlined release handoff.
  - Technical: promotes pending release-note fragments into the published changelog, clears consumed fragments, validates version consistency, and prepares the canonical release asset/checksum flow.
  - Risk/Migration: release signing/notarization status must still be recorded in the GitHub release body.


## 0.1.18 — 2026-07-14

### Added

- T566 — Added compact completion-percentage tags to Kanban cards so operators can scan canonical checklist progress without opening task details.
  - Risk/Migration: none.

### Changed

- T568 — Cut Pivan `0.1.18` with synchronized app/package/Tauri/Cargo metadata, promoted release notes, and a streamlined release handoff.
  - Technical: promotes pending release-note fragments into the published changelog, clears consumed fragments, validates version consistency, and prepares the canonical release asset/checksum flow.
  - Risk/Migration: release signing/notarization status must still be recorded in the GitHub release body.


- T567 — Pivan now keeps canonical primary repository clones under its app-owned Application Support repositories root instead of inside the selected task workspace.
  - Technical: adds `PIVAN_REPOSITORIES_ROOT`, external repository discovery/watch/diff routing, and aligned bootstrap/task-worktree contributor tooling while retaining the separate app-owned worktrees root.
  - Risk/Migration: existing nested clones are not moved or discovered automatically; verify dirty/untracked/unpushed state and linked worktrees before manually transitioning or recloning.

### Removed

- T564 — Replaced `pivan-harness kanban-json-migrate` with the read-only `pivan-harness kanban-json-validate` command now that every supported workspace file uses Kanban schema v1.
  - Technical: Removes legacy conversion/write modes while preserving strict shape, lifecycle-profile, nested repository/PR, scheduler, guardrail, transition, and forward-compatible active HITL validation.
  - Risk/Migration: The unreleased beta migration alias is removed immediately; update local automation to call `pivan-harness kanban-json-validate` without `--write` or `--check`.


## 0.1.17 — 2026-07-14

### Added

- T563 — Pivan now retains 30 days of local harness Check errors and same-session recoveries for later failure-pattern analysis without changing the Editor toolbar indicator.
  - Technical: writes production- and development-enabled schema-v1 JSONL under the selected workspace's ignored `.pivan-state-log/local-ci-history/` path, preserving repeated occurrences with bounded diagnostics and best-effort retention.
  - Risk/Migration: history remains local-only; no existing settings or toolbar interactions change.

### Changed

- T560 — Cut Pivan `0.1.17` with synchronized app/package/Tauri/Cargo metadata, promoted release notes, and a streamlined release handoff.
  - Technical: promotes pending release-note fragments into the published changelog, clears consumed fragments, validates version consistency, and prepares the canonical release asset/checksum flow.
  - Risk/Migration: release signing/notarization status must still be recorded in the GitHub release body.


- T560 — Pivan now creates task worktrees for GUI, workspace, and arbitrary cataloged repositories under one app-owned Application Support root, with Spotlight markers created before worktree content and migration-safe audit evidence for legacy roots.
  - Technical: adds the installed `pivan-harness task-worktree` command, collision-safe repository/branch path resolution, explicit root overrides, generic GUI discovery coverage, and read-only legacy migration planning that rejects unregistered parent-Git false positives.
  - Risk/Migration: active, dirty, unpushed, process-owned, locked, or unregistered legacy entries remain blocked for explicit resolution; cleanup never treats age or parent Git discovery as deletion proof.

- T561 / PR #435 — Kanban and Cockpit task details now keep the default blocker list focused on operator-actionable gates while retaining compact branch diagnostics in the collapsed raw disclosure.
  - Technical: duplicate-run protection and dispatcher eligibility safeguards remain unchanged.
  - Risk/Migration: none.

### Fixed

- T152 — Fixed Pivan task PR creation so caller-relative task-local body files remain usable after the helper enters another source repository.
  - Technical: resolves relative body-file paths against the invocation directory before changing repository context.
  - Risk/Migration: none; absolute body-file paths remain supported.


## 0.1.16 — 2026-07-14

### Added

- T526 — Added a New Pi Session mode chooser so the editor toolbar and `⌘⇧N` can start a plain session, open the existing resume picker, or launch an epic-focused assistant with optional per-session model/thinking overrides.
  - Technical: resume mode reuses the existing Pi RPC `list_sessions` picker after overrides/defaults are applied, while epic assistant sessions get an epic label/name and a policy-preserving initial prompt.
  - Risk/Migration: none.

- T535 — Added a reusable session lifecycle memory profile that repeats Pi session open/run/close/settle cycles and reports conservative retained-memory trend classifications.
  - Technical: The profiler records build identity, process memory buckets, DOM/session lifecycle counters, and redacted activity-log counts without storing raw prompts or session transcript content.
  - Risk/Migration: none.

### Changed

- T555 — Cut Pivan `0.1.16` with synchronized app/package/Tauri/Cargo metadata, promoted release notes, and a streamlined release handoff.
  - Technical: promotes pending release-note fragments into the published changelog, clears consumed fragments, validates version consistency, and prepares the canonical release asset/checksum flow.
  - Risk/Migration: release signing/notarization status must still be recorded in the GitHub release body.


- T147 — Added a deploy/release approval option to Kanban Start so ordinary checked PR merges and their configured push-triggered CI/CD can run autonomously when no applicable HITL gate or policy prohibition is selected.
  - Technical: preserves explicit no-deploy rules and manual production, fleet rollout, failed-check, conflict, unsafe-branch, credential, direct-push, and bypass stops; older Kanban metadata defaults the new gate to off.
  - Risk/Migration: none; operators can opt into a persisted deploy/release approval default in App Settings.

- T150 — Pivan task runs now use one shared harness PR helper for every source worktree instead of relying on a RepoHub-only script.
  - Technical: Dispatcher guidance passes the source worktree explicitly to `pivan-harness task-pr`; the RepoHub-local helper was removed.
  - Risk/Migration: Update active automation to invoke the shared helper from the `km-repo-tasks` harness checkout.

- T512 — Rebranded the active product, installer/setup guidance, and current operator-facing surfaces to Pivan while replacing hardcoded owner-specific clone/release examples with neutral placeholders.
  - Technical: updates app metadata, setup/readiness copy, scripts, tests, workspace scaffold templates, and Pivan-prefixed environment/log/storage identifiers where safe.
  - Risk/Migration: repository/package path literals such as `repohub-gui` remain intentionally unchanged until a separate repository rename; legacy historical release-note entries are unchanged.

- T513 — Replaced task-version Kanban run state with canonical `kanban.json` files.
  - Technical: GUI, workspace-scaffold, and harness helpers now read and write camelCase JSON metadata instead of markdown fields.
  - Risk/Migration: existing `epics/**/v*/kanban.md` files are migrated to `kanban.json`; converter warnings are retained in JSON metadata for fields outside the typed model.

- T520 — Reduced live Pi session stream pressure by sharing Pi RPC event listeners across sessions, coalescing high-frequency stream updates, and precomputing ActivityFeed pairing work for large transcripts.
  - Technical: stream buffers flush on frame cadence and terminal events so final text, thinking, and tool-call content remains complete.
  - Risk/Migration: none.

- T524 — Pivan now proactively cleans only audit-classified safe stale task-scoped dev process groups after workspace startup/scheduled cleanup, with rate limiting, opt-out controls, and concise diagnostics when cleanup occurs or needs review.
  - Technical: invokes the generic RepoHub workspace dev-process audit script in `--apply --safe-only --json` mode after workspace root resolution.
  - Risk/Migration: automatic cleanup is conservative; set `PIVAN_DISABLE_STALE_DEV_PROCESS_CLEANUP=1` or localStorage `repohub-gui.disable-stale-dev-process-cleanup=true` to opt out.

- T528 / PR #399 — Pi session tabs no longer expose sidebar double-click or F2 rename prompts; rename sessions with `/name <session-name>` in the Pi input instead.
  - Technical: Preserves the existing Pi RPC `set_session_name` command path and label synchronization after successful `/name` responses.
  - Risk/Migration: Operators who used tab double-click/F2 should switch to `/name <session-name>`.

- T529 — Moved Pi session startup prompt builders into the dedicated prompt-template area and softened epic assistant sessions toward analysis, opinions, planning, and lightweight operational help by default.
  - Technical: the epic assistant, harness sync repair, and local harness Check repair prompts now live under `src/promptTemplates/`, while durable code/docs/config work remains gated by normal Pivan task/worktree/PR/validation policy.
  - Risk/Migration: none.

- T531 — New Pivan task worktrees now default to the app-owned Application Support root with `.metadata_never_index` markers, while legacy workspace worktrees remain discoverable.
  - Technical: Updates the task worktree helper, GUI git discovery, dev-process/worktree audits, Kanban prompt guidance, App Settings, and operator docs for the Spotlight-safe root.
  - Risk/Migration: Existing `repos/_worktrees` worktrees are not moved or deleted automatically; operators can add the displayed Application Support worktree root to macOS Spotlight Privacy for stronger indexing exclusion.

- T532 — Guided Create task sessions now treat audit, analysis, and research wording as creation-time scoping by default, so they create the actionable execution task unless an explicit audit/report deliverable or policy gate applies.
  - Risk/Migration: none.

- T534 — Moved mandatory task skill prereads out of the generic workspace scaffold guidance and into the guided task-creation and Kanban task-run prompts that need them.
  - Technical: The shipped `AGENTS.md` scaffold now delegates required skill/helper reads to prompt-specific workflows and invoked subflows while prompt tests pin the creation/execution preread contracts.
  - Risk/Migration: Existing live workspaces are unchanged; newly scaffolded workspaces rely on GUI workflow prompts for task-specific read tracking.

- T536 / PR #405 — Cockpit Diff now badges total visible edits and adds an opt-in toggle for hidden harness/task-state edits.
  - Technical: Default Diff filtering still hides root harness files while preserving `repos/**` paths.
  - Risk/Migration: none.

- T537 — Moved guided Create task intake into the ⌘⇧N New Pi Session dialog as a fourth mode and removed the separate ⌘⇧T Create task launcher.
  - Risk/Migration: operators should use ⌘⇧N → Create task instead of the removed direct shortcut.

- T538 — Changed the toolbar memory indicator to show macOS physical footprint first when available, with explicit RSS fallback labelling.
  - Technical: The backend now parses bounded `footprint` output for the app and WebKit helpers while preserving RSS/process-tree diagnostics in the tooltip.
  - Risk/Migration: none.

- T539 — Removed the verbose Spotlight Privacy guidance from App Settings while keeping the task worktree root visible.
  - Risk/Migration: none; worktree allocation and discovery behavior are unchanged.

- T542 — Kanban operational state now uses a versioned validated schema with independent repository, branch, deployment, and multiple-PR records.
  - Technical: adds schema-v1 normalization, typed timestamps/flags/transitions through deterministic task close, canonical nested-PR terminal verification, multi-PR CI monitoring and detail rendering, strict workspace migration, and scaffold drift enforcement.
  - Risk/Migration: existing workspaces must run `pivan-harness kanban-json-migrate . --write`; ambiguous historical prose is retained as audit evidence rather than treated as active execution state.

- T547 — Made the toolbar memory signal compact and trend-aware, with quiet normal styling, conservative sustained-growth attention states, and clearly identified RSS fallback diagnostics.
  - Technical: Uses a bounded cache-aware physical-footprint history; repeated cached polls and RSS fallback values do not contribute trend evidence.
  - Risk/Migration: none.

- T548 — Made the Editor toolbar CI status immediately identifiable and gave passed, pending, failed, unavailable, and unknown states distinct semantic styling while preserving their existing details and actions.
  - Risk/Migration: none.

- T551 — Completed the Pivan technical identity migration so development and production executables, package metadata, runtime artifacts, persisted preferences, and current documentation consistently use Pivan naming.
  - Technical: Adds one-way migration from legacy browser preference keys and bounded detection for legacy executable/process artifacts while retaining the unchanged `repohub-gui` repository identity.
  - Risk/Migration: Existing preferences migrate automatically on first read; old and new Pivan builds should not be run concurrently during upgrade.

- T552 / PR #424 — Split shared Kanban and Cockpit task details into separate PR, CI, and review-state fields so each status is easier to scan while retaining PR links and task backlinks.
  - Technical: preserves canonical per-repository/per-PR ordering and metadata while keeping the existing no-PR autonomy signal and CI monitor behavior.
  - Risk/Migration: none.

- T553 — Guided Create task sessions now show their successfully reserved task in Cockpit with a compact Planning indicator while ticket expansion continues, without starting task execution or changing the current Cockpit view.
  - Technical: validates correlated canonical task-stub publication evidence for live and resumed Pi RPC sessions and rejects unrelated task references or task-shaped output.
  - Risk/Migration: none.

- T555 — Pivan now owns, tests, and installs the complete workspace harness toolchain behind the versioned `pivan-harness` CLI, so fresh and upgraded workspaces no longer carry executable `scripts/` implementations.
  - Technical: the unified PKG installs collision-checked `/usr/local/bin/pivan-harness` and versioned diagnostics backed by `/usr/local/share/pivan-harness`; portable tests run in Pivan CI on Linux with macOS Bash 3.2 coverage.
  - Risk/Migration: publish and install-verify this compatible PKG before merging the paired `km-repo-tasks` script-removal PR; rollback requires a compatible previous PKG/workspace commit pair.

- T556 — Startup setup can now clone an operator-supplied SSH or HTTPS Git repository into an editable destination, connect only compatible Pivan workspaces, and present Workspace, Prerequisites, and Pi readiness in one ordered flow.
  - Technical: clone review validates host-agnostic remote forms, uses exact process arguments, and retains incompatible cloned content with marker-level feedback instead of selecting it.
  - Risk/Migration: existing selected-workspace and local scaffold flows remain available; incompatible clones require operator review or a different destination before retrying.

- T557 — New Pi Session now opens with Create task selected and listed first, while Plain session moves to the final option.
  - Risk/Migration: Operators starting a plain session now select Plain session explicitly.

- T559 — Pivan WebView helpers now use Pivan-identifiable development and production origins while preserving bundled assets, isolated development ports, HMR, IPC, plugins, and capability security.
  - Technical: development uses `pivan.localhost`; production uses the supported `pivan://localhost` custom protocol and Tauri asset resolver.
  - Risk/Migration: none.

### Fixed

- T145 — Normalized Kanban done transitions to retain `Done evidence pending` until deterministic finalization marks `Complete`.
  - Technical: prevents stale close substates from requiring manual state repair while preserving terminal-verifier gates.
  - Risk/Migration: existing task state remains compatible; finalization still owns the terminal `Complete` update.

- T516 — Local harness Check status now recovers from transient failed or unavailable states when later monitor snapshots pass, and stale failures are marked unknown/unavailable when a sweep completes without a fresh snapshot.
  - Technical: The CI monitor starts the backend scheduler only after the frontend snapshot listener is registered, reducing missed initial local-check snapshots.
  - Risk/Migration: none.

- T521 — Fixed Pi Session `/name` so it persists the actual Pi session display name and only updates the visible session label after Pi accepts the rename.
  - Technical: Rename failures now surface an error instead of leaving the Pivan tab label out of sync with Pi session metadata.
  - Risk/Migration: none.

- T522 — Fixed Cockpit live task display so multi-session Pi RPC work no longer lets ambiguous `.lock` activity from another task overwrite the selected session's task header or task tabs.
  - Technical: task activation now requires explicit session provenance when multiple Pi RPC sessions are registered, while Kanban start/resume and manual resume keep using their confident session IDs.
  - Risk/Migration: none.

- T523 — Reduced active Pi session render churn by bounding transcript auto-follow work and keeping more historical activity entries lazy/collapsed.
  - Technical: Auto-follow now skips no-op scroll writes, coalesces burst updates, pauses while hidden, and limits eager completed markdown/backlog rendering.
  - Risk/Migration: none.

- T525 — Restored Pivan main-window size and position persistence across normal app relaunches.
  - Technical: pins the main Tauri window label and limits the window-state plugin to native placement state.
  - Risk/Migration: no RepoHub-era window-state migration; new Pivan launches remember placement going forward.

- T527 — Restored Cockpit Session live Pi transcript follow-to-bottom behavior after late WebKit layout growth and hid malformed thinking redaction markers such as `<!-- —>` from visible thinking output.
  - Technical: adds a one-frame pinned-feed settle recheck and normalizes dash-only HTML-comment artifacts in thinking entries.
  - Risk/Migration: none.

- T530 — Restored literal rendering for Pi thinking output, including HTML-comment-looking provider/model text, while collapsing older thinking entries after the latest three to reduce Cockpit Session transcript noise.
  - Technical: removes thinking-text cleanup and applies a display-only collapse-depth policy for thinking entries.
  - Risk/Migration: none.

- T533 — Resolved the selected-workspace scaffold drift warning by aligning the bundled Pivan workspace scaffold with the current harness baseline while preserving real drift detection.
  - Technical: The scaffold drift audit now scans only template-owned roots, avoiding broad workspace traversal when validating selected workspaces.
  - Risk/Migration: none.

- T540 — Closed Pi sessions now reliably release late-registering RPC event subscriptions, and lifecycle memory diagnostics distinguish a stable post-close plateau from cross-instance WebKit helper contamination.
  - Technical: close evidence now includes session/activity/diff owners and footprint buckets; trend analysis compares the longest settle per cycle and rejects runs whose helper counts change.
  - Risk/Migration: none.

- T543 — Kept inline Pi questionnaires fully visible at the activity-feed bottom after their layout settles, while preserving intentional manual scrollback.
  - Technical: Idle and running transcript DOM growth now share the bounded, coalesced follow-latest scheduler.
  - Risk/Migration: none.

- T544 / PR #416 — Local validation now runs reliably from task worktrees under the app-owned Application Support path, including version consistency and Rust repository-discovery tests.
  - Technical: version checks decode Node file URLs canonically, and repository-discovery fixtures isolate `HOME` without changing production feature-worktree discovery.
  - Risk/Migration: none.

- T545 — Restored Sidebar diffs for changed files in Pivan-managed Application Support worktrees while keeping unrelated external filesystem paths inaccessible.
  - Technical: HEAD and working-tree diff reads now share a canonical, diff-only authorization boundary for workspace and Pivan worktree roots.
  - Risk/Migration: none.

- T546 — Pi session tabs now keep Pi's persisted display name across launch, `/name`, state refresh, and resume instead of being overwritten by task or Kanban metadata.
  - Technical: new sessions persist their human-friendly tab label, while legacy unnamed resumed sessions receive a persisted `Pi N` name.
  - Risk/Migration: none; historical session files are named only when opened or resumed.

- T549 — Cockpit Diff now preserves Pi `write`-created files as truthful write/new-file history in live and resumed sessions, including retained harness/task-state writes revealed by the existing opt-in toggle.
  - Technical: keeps canonical live event deduplication and distinguishes durable resumed write-finalizer payloads from explicit input-preview fallback provenance.
  - Risk/Migration: none.

- T550 — Fixed Sidebar Pi session switches so followed transcripts immediately show their latest output without waiting for new activity, while preserving intentional manual scrollback.

- T554 — Restored complete Pi session output, questionnaire rendering, and a responsive `/resume` picker when Pivan has a large session history.
  - Technical: keeps naming callbacks fresh without rebuilding the active Pi RPC listener set and preselects 30 recent session files before parsing JSONL metadata, preserving shared-listener backpressure and close cleanup.
  - Risk/Migration: none.

- T558 / PR #431 — Restored guided Create-task Cockpit association and Planning artifacts when task creation succeeds with canonical helper warnings before its JSON result.
  - Technical: Live and resumed sessions share a bounded terminal-result parser that keeps malformed, arbitrary, ambiguous, and trailing output fail-closed.
  - Risk/Migration: none.


## 0.1.15 — 2026-07-08

### Added

- T508 — Kanban dispatcher-managed Pi sessions now persist the latest cumulative session cost in `kanban.json` and show it in shared Kanban/Cockpit Details.
  - Technical: Cost refresh uses Pi RPC `get_session_stats.cost` after turn completion and is gated to dispatcher session context.
  - Risk/Migration: Existing tasks without recorded cost continue to show the no-cost fallback until a future dispatcher run writes cost.

- T510 — Added a toolbar repair flow for failed or unavailable local harness Check states so operators can start a guided Pi repair session with bounded diagnostics from the Check indicator.
  - Technical: the repair prompt includes local Check state, failing/pending checks, bounded error output, scheduler context, and RepoHub safety gates; it authorizes bounded operational generated-state repair without creating a separate task while preserving task requirements for source/config/policy changes. File-watcher local-check requests now wait for a short quiet window and ignore deleted-file events to reduce non-atomic edit churn.
  - Risk/Migration: none.

### Changed

- T515 — Cut RepoHub `0.1.15` with synchronized app/package/Tauri/Cargo metadata, promoted release notes, and a streamlined release handoff.
  - Technical: promotes pending release-note fragments into the published changelog, clears consumed fragments, validates version consistency, and prepares the canonical release asset/checksum flow.
  - Risk/Migration: release signing/notarization status must still be recorded in the GitHub release body.


- T509 — Pi readiness "Open docs" buttons now link to targeted pi.dev docs sections instead of the raw GitHub repo README.
  - Pi CLI and RPC checks open the Quick Start guide.
  - Models/auth checks open the Providers documentation.
  - Default model checks open the Settings documentation.
  - Technical: replaced the single shared `PI_DOCS_URL` constant with per-check constants (`PI_CLI_DOCS_URL`, `PI_PROVIDERS_DOCS_URL`, `PI_SETTINGS_DOCS_URL`) in `prerequisite_ops.rs`.
  - Risk/Migration: none.

### Fixed

- T507 — Synced the app-maintained workspace scaffold with the current RepoHub harness so About/startup readiness no longer warns about template drift for the canonical workspace, including the new `bash-cli` skill guidance.
  - Technical: Refreshes the scaffold-owned `rh-task`, task-state, bootstrap, and `bash-cli` files and keeps drift guardrails/tests aligned.
  - Risk/Migration: none.

- T511 — Local Harness Check now runs generated summary auto-repair before reporting generated-state drift as failed, while preserving the repair-session path for non-trivial failures.
  - Technical: uses the existing `validate-harness.sh --repair-generated-progress` mode before the script-test check.
  - Risk/Migration: local checks may update generated summary files in the selected workspace; non-generated failures still surface as failed Check diagnostics.

- T514 — Fixed memory diagnostics so direct defunct child processes are counted even when macOS reports them only as `<defunct>`.
  - Technical: the process-tree parser now classifies direct zombie children before live Pi-child command matching.
  - Risk/Migration: none.


## 0.1.14 — 2026-07-06

### Changed

- T506 — Cut RepoHub `0.1.14` with synchronized app/package/Tauri/Cargo metadata, promoted release notes, and a streamlined release handoff.
  - Technical: promotes pending release-note fragments into the published changelog, clears consumed fragments, validates version consistency, and prepares the canonical release asset/checksum flow.
  - Risk/Migration: release signing/notarization status must still be recorded in the GitHub release body.


- T501 — Editor toolbar Create task and New Pi Session buttons now show visible shortcut badges (⌘⇧T and ⌘⇧N), matching the Cockpit/Kanban shortcut badge pattern.
  - Technical: added `.editor-action-btn--icon-shortcut` CSS modifier and `.editor-action-shortcut` spans to the two toolbar buttons with no behavior or layout changes.
  - Risk/Migration: none.

- T502 — The editor toolbar workspace health indicator now reports local RepoHub harness checks instead of GitHub Actions harness/control runs, with GitHub PR CI monitoring preserved separately.
  - Technical: local checks run harness validation plus script tests from the selected workspace with coalesced file-change triggers, no overlapping runs, and a minimum one-minute scheduler backoff.
  - Risk/Migration: workspace harness-state health is now local-first; the km-repo-tasks GitHub workflow is reduced to script-test coverage for script/workflow changes.

- T503 — Renamed the Sidebar task tab to Epics and simplified it into an epics-only browser with epic-level links, leaving detailed task rows and task operations to Kanban.
  - Risk/Migration: Operators should use Kanban for task-level browsing and task artifact shortcuts that no longer appear in the Sidebar Epics view.

- T504 — Made Cockpit Details metadata cards more compact so scheduler, CI/session, and branch review facts scan with less wasted space.
  - Technical: keeps shared Kanban detail rendering while using Cockpit-scoped responsive sizing for medium-length metadata fields.
  - Risk/Migration: none.

- T505 — Startup/setup readiness now accepts either GitHub SSH or HTTPS/GitHub CLI-backed Git access, while keeping SSH as the default clone path and offering HTTPS as a visible clone alternative.
  - Technical: Adds a combined GitHub access prerequisite, preserves transport-specific diagnostics, and wires clone protocol selection through command preview and confirmed clone execution.
  - Risk/Migration: RepoHub still stores no GitHub credentials; operators must configure SSH, Git credential helpers, or `gh auth login` outside the app.


## 0.1.13 — 2026-07-06

### Added

- T490 — Added durable Kanban dispatcher execution-model traceability so task runs record and display the Pi model used, or a clear unresolved/default fallback when the exact model is unavailable.
  - Technical: Extends scheduler metadata parsing/writing and task detail rendering for the new execution-model field.
  - Risk/Migration: Existing `kanban.json` files without execution-model metadata continue to parse and display a placeholder.

- T491 / PR #361 — Added a clickable harness out-of-sync toolbar indicator that opens the standard Pi session model/thinking dialog and launches a guided repair session with bounded sync diagnostics.
  - Technical: the repair prompt includes the harness root, branch/upstream, ahead/behind counts, and capped changed-file status from the current GUI git snapshot before asking Pi to re-check live state.
  - Risk/Migration: none.

### Changed

- T500 — Cut RepoHub `0.1.13` with synchronized app/package/Tauri/Cargo metadata, promoted release notes, and a streamlined release handoff.
  - Technical: promotes pending release-note fragments into the published changelog, clears consumed fragments, validates version consistency, and prepares the canonical release asset/checksum flow.
  - Risk/Migration: release signing/notarization status must still be recorded in the GitHub release body.


- T497 — Resumed Pi sessions that can be confidently matched to a RepoHub task now update the visible Sidebar Pi Sessions label to the task label format used by Kanban-started sessions.
  - Technical: Manual `/resume` reuses the shared task Pi session label formatter while preserving no-match and ambiguous-session no-op behavior.
  - Risk/Migration: none.

### Fixed

- T493 — Fixed unified installer prerequisite setup so Pi npm bootstrap failures are deferred with bounded diagnostics instead of failing the whole macOS package install after the app payload is copied.
  - Technical: Pi npm setup now prefers the discovered npm binary's sibling Node on PATH, logs exit status plus bounded stdout/stderr, and records manual Terminal recovery guidance.
  - Also fixed Pi readiness copy actions for model/login remediation to copy terminal-safe `pi` commands while keeping slash-command/manual configuration steps in explanatory text.
  - Risk/Migration: failed Pi setup may require the operator to run `pi`, `/login`, or `/model` manually after install; the app install itself should complete.

- T494 — Replaced normal smoke screenshots with an in-app self-snapshot bridge path that renders RepoHub's DOM to PNG without macOS `screencapture`, Screen Recording permission, window IDs, or desktop visibility.
  - Technical: `capture-self` is available in production capture-only mode and the screenshot helper now writes PNGs through the app backend after frontend DOM rendering.
  - Risk/Migration: screenshots capture the app content area rather than native macOS window chrome.

- T496 — Kanban task-card Start now preallocates a deterministic Pi session file path anchored to the task epic before launching Pi, so Resume can rely on the recorded `Pi session path` instead of a best-effort session-name lookup.
  - Technical: Dispatcher-managed task sessions launch Pi with `--session <path>` and record that exact JSONL path in `kanban.json`.
  - Risk/Migration: Existing runs without a recorded `Pi session path` remain non-resumable until restarted or repaired.

- T498 — Fixed the Kanban `My tasks` filter so it includes tasks created by the current workspace git user as well as tasks locked by that user.
  - Technical: parses canonical `**Created by:**` checklist metadata into task summaries and matches it alongside `.lock` ownership.
  - Risk/Migration: historical tasks without creator metadata continue to match by lock ownership only.


## 0.1.12 — 2026-07-03

### Added

- T482 — Added a production-safe UI-blocking profiler that can be enabled through the local bridge to rank RepoHub GUI responsiveness bottlenecks by total blocking time and frequency during multi-session typing workloads.
  - Technical: Aggregates bounded in-memory buckets for DOM input-event context, Redux actions, Pi RPC handlers, file-watcher routes, existing perf-trace timings, and main-thread stalls with safe attribution and redacted metadata.
  - Risk/Migration: Diagnostics remain off by default; use `node scripts/ui-blocking-profiler.mjs enable|summary|disable` when collecting evidence.

- T484 — Added right-click file actions to Sidebar Diff rows and Files search results, matching the Files tree quick actions while preserving existing click-to-open behavior.
  - Technical: Reuses a shared file context-menu component and suppresses Delete for deleted Diff entries.
  - Risk/Migration: none.

### Changed

- T488 — Cut RepoHub `0.1.12` with synchronized app/package/Tauri/Cargo metadata, promoted release notes, and a streamlined release handoff.
  - Technical: promotes pending release-note fragments into the published changelog, clears consumed fragments, validates version consistency, and prepares the canonical release asset/checksum flow.
  - Risk/Migration: release signing/notarization status must still be recorded in the GitHub release body.


- T475 — Kanban Epic and Lane filter groups now offer matching `Select all` and `Select none` controls for quicker filter resets and empty-selection checks.
  - Risk/Migration: Existing saved filter preferences remain compatible.

- T477 — Updated Cockpit General read-size summaries so repeated reads of the same file aggregate into one consumed-size row, partial reads count the returned bytes, and redundant raw `read` row labels are removed.
  - Technical: `Largest files read` now ranks paths by aggregate exact bytes from successful read-equivalent results while preserving unavailable-size fallback counts.
  - Risk/Migration: none.

- T479 — Startup readiness now warns when a selected workspace's template-owned harness files differ from the app-maintained scaffold, while ignoring developer-added workspace extras as informational detail.
  - Technical: refreshed the scaffold's reusable harness files and added a repeatable scaffold drift check for future sync audits.
  - Risk/Migration: none; the mismatch check is read-only and non-blocking.

- T480 — Renamed the Kanban Filters current-user group to `Assignee` and narrowed its desktop layout so `My tasks` no longer consumes an equal filter column.
  - Risk/Migration: none.

- T483 — About diagnostics now retain non-blocking startup readiness warnings, including workspace template drift, so operators can review warning details after the setup wizard proceeds.
  - Technical: startup readiness warnings are captured in a lightweight frontend diagnostics snapshot and rendered in a compact, scroll-bounded About diagnostics section.
  - Risk/Migration: none.

- T486 — Polished Kanban Filters so the Assignee control is quieter and Epics has more room than the shorter Lanes filter group.
  - Risk/Migration: none.

- T487 — Cockpit General now shows each Largest files read row as read count before aggregate size, including `1 read` for single-read files.
  - Technical: preserves existing file-read aggregation and ranking while changing only the row metadata presentation.
  - Risk/Migration: none.

### Fixed

- T478 — Fixed Pi session Running/Idle status so short pauses and `message_end` do not make active turns look Idle, while real turn completion switches to Idle promptly.
  - Technical: `pi-rpc:done` is now the shared turn boundary for Pi RPC and cockpit status, with duplicate backend `status idle` events de-duplicated after done.
  - Risk/Migration: none.

- T481 / PR #353 — Fixed manual New Pi Session launches so their Pi Sessions row appears at the bottom below existing task-created sessions while keeping the new session selected.
  - Risk/Migration: none.

- T485 / PR #357 — Updated the app-maintained workspace scaffold with current RepoHub git/task skill guidance so selected-workspace readiness no longer reports stale template drift for those files.
  - Technical: refreshed the scaffold copies of `.agents/skills/rh-gh-git/SKILL.md` and `.agents/skills/rh-task/SKILL.md` from the canonical workspace baseline.
  - Risk/Migration: none.


## 0.1.11 — 2026-07-02

### Added

- T470 — Added a Kanban Filters `My tasks` toggle that focuses the board on tasks locked by the selected workspace's current `git config user.name`.
  - Technical: The workspace summary now reports current-user resolution status so the UI can disable the filter instead of silently hiding cards when the git user is unavailable.
  - Risk/Migration: Existing Epic/Lane filter preferences migrate with `My tasks` defaulting off.

### Changed

- T476 — Cut RepoHub `0.1.11` with synchronized app/package/Tauri/Cargo metadata, promoted release notes, and a streamlined release handoff.
  - Technical: promotes pending release-note fragments into the published changelog, clears consumed fragments, validates version consistency, and prepares the canonical release asset/checksum flow.
  - Risk/Migration: release signing/notarization status must still be recorded in the GitHub release body.


- T456 — Production builds now ignore the generic `REPOHUB_DEV_BRIDGE` flag for full bridge control while preserving the default capture-only screenshot endpoint and explicit `REPOHUB_SMOKE_BRIDGE=1` smoke path.
  - Technical: release-mode bridge selection treats `REPOHUB_DEV_BRIDGE` as a debug-build-only control flag.
  - Risk/Migration: production smoke automation that needs UI-driving commands must use `scripts/launch_prod_smoke_bridge.sh` / `REPOHUB_SMOKE_BRIDGE=1`; screenshot capture-only workflows are unchanged.

### Changed

- T457 — Swapped the Cockpit General tab positions of `Largest tool results` and `Skills & commands read` so the higher-value tool-results widget appears in the upper-right quadrant.
  - Technical: adjusted CSS grid-area mappings for the context and tools quadrants plus the narrow responsive template order; widget data, row actions, expansion, and empty states are unchanged.
  - Risk/Migration: none.

- T462 — Guided Create task summaries now ask agents to include clickable Markdown links to the created checklist, plan, and trace artifacts.
  - Technical: Updates the guided task-creation prompt contract and prompt coverage tests.
  - Risk/Migration: none.

- T464 — Clarified RepoHub workspace scaffold guidance so durable code/docs/harness changes require a task while short transient operational actions can proceed without creating a new ticket.
  - Technical: mirrors the ticket-boundary rule in scaffold `AGENTS.md` and `rh-task` skill guidance.
  - Risk/Migration: none.

- T471 — Added memory-retention diagnostics that separate RepoHub backend, WebContent, WebKit GPU/Networking, direct Pi children, defunct direct Pi children, and overall process-tree RSS.
  - Technical: Adds a reusable dev-bridge memory retention smoke that records memory buckets plus mounted/hidden DOM surface proxies across Cockpit Session, General, AI Trace, Diff, and editor diff transitions.
  - Docs: Documents the reusable memory-retention smoke workflow, interpretation guidance, and profiling safety boundaries in `docs/dev-bridge.md`.
  - Risk/Migration: none.

### Fixed

- T458 — Smoothed Pi session Running/Idle status so brief mid-response hiccups no longer make the Sidebar, Cockpit Pi Harness, or bottom status bar flash Idle before activity resumes.
  - Technical: Active-turn idle/done events now settle after a 5-second grace window that is cancelled by resumed Pi activity and bypassed by disconnect/error terminal paths.
  - Risk/Migration: none.

- T459 — Surface terminal Pi/provider errors such as `Error: 402 Insufficient Balance` in Cockpit Session instead of leaving them hidden in Pi logs.
  - Technical: classifies terminal Pi stderr failures and includes top-level Pi error records in session-history activity while preserving context-overflow auto-compaction recovery.
  - Risk/Migration: none.

- T460 — Bounded Pi activity and Cockpit result rendering so long sessions no longer retain large hidden tool-result bodies or closed details DOM in memory.
  - Technical: Adds a live full-body budget for recent Pi activity compaction, keeps Cockpit General largest-result rows summary-first, and unmounts lazy details content when rows close.
  - Risk/Migration: none.

- T461 — Fixed startup readiness so confirming a valid selected workspace clears the stale Workspace blocker and opens RepoHub using that selected workspace instead of fallback discovery.
  - Technical: hydrates app workspace state from the selected workspace summary and makes persisted workspace selection win over environment/default/ancestor fallback resolution.
  - Risk/Migration: none.

- T463 — Fixed the macOS installer Pi setup path so a missing Pi CLI is installed into a RepoHub-owned prefix with a `/usr/local/bin/pi` wrapper for normal new Terminal sessions.
  - Technical: prerequisite setup now verifies `pi` from the console user's login shell, avoids overwriting non-RepoHub `/usr/local/bin/pi`, and keeps Pi auth/model configuration operator-owned.
  - Risk/Migration: if `/usr/local/bin/pi` is occupied by another file, setup defers with log guidance instead of replacing it.

- T465 / PR #337 — Fixed Cockpit Diff so Pi-captured edits under `repos/**`, including task worktrees, stay visible even when their paths look like RepoHub harness files.
  - Technical: root workspace harness/task-state files outside `repos/**` remain filtered from Cockpit Diff.
  - Risk/Migration: none.

- T466 — Hardened native harness git sync so safe generated-summary rebase conflicts use index-level conflict evidence and refuse to stage regenerated summary files that still contain conflict markers.
  - Technical: Adds a `git ls-files -u` fallback around generated-summary autoresolution and targeted Rust coverage for marker-free generated index conflicts.
  - Risk/Migration: none.

- T468 — Reduced Pi RPC streaming churn so typing stays responsive while active sessions are receiving output.
  - Technical: keeps Pi session status selectors reference-stable when stream activity changes do not change session status, avoiding unnecessary full session-shell rerenders.
  - Risk/Migration: none.

- T469 — Kanban Resume now only shows the `resume available` badge and Resume action when `kanban.json` records a preserved Pi session path that exists on the current machine.
  - Technical: board/detail availability and the Resume click path both require the recorded `Pi session path`; the UI no longer scans Pi session history by `Pi session name`.
  - Risk/Migration: interrupted runs without a recorded `Pi session path`, or with a path from another machine, no longer appear resumable until a local path is recorded.

- T472 — Fixed Pi sessions that could remain Running after the final assistant stream ended, so completed answers settle to Idle and AI Trace switches to completed markdown rendering.
  - Technical: Uses the `message_end` event as a bounded fallback through the shared Pi RPC idle-settle path when `done`/idle does not arrive.
  - Risk/Migration: none.

- T474 — Restored Pi session streaming listener ownership so Cockpit draft preservation no longer causes Pi RPC subscription churn during streamed responses.
  - Technical: Pi Harness runtime state is panel-owned again with stable RPC setters; async completion settling remains covered as protocol-level handling.


## 0.1.10 — 2026-07-01

### Added

- T443 — Added a local-first Create new workspace flow that scaffolds a fresh RepoHub workspace from app-maintained templates, initializes local git without a remote, and blocks workspace switching/creation while GUI Pi sessions are active.
  - Technical: includes embedded scaffold assets plus startup wizard and App Settings controls.
  - Risk/Migration: existing select and clone workspace paths remain available.

### Changed

- T455 — Cut RepoHub `0.1.10` with synchronized app/package/Tauri/Cargo metadata, promoted release notes, and a streamlined release handoff.
  - Technical: promotes pending release-note fragments into the published changelog, clears consumed fragments, validates version consistency, and prepares the canonical release asset/checksum flow.
  - Risk/Migration: release signing/notarization status must still be recorded in the GitHub release body.


- T428 / PR #299 — Added a session-wide total-size badge to Cockpit General’s Largest tool results widget so operators can see the total exact bytes represented by non-read tool outputs.
  - Technical: totals all exact non-read result records before the existing top-10 display cap and preserves unavailable-size copy for legacy/no-source records.
  - Risk/Migration: none.

- T432 — Sidebar Diff git diff tabs now use a unified single-column view with syntax highlighting for supported source files.
  - Technical: reuses the shared read-only diff syntax highlighter opt-in path and preserves plaintext fallback for unsupported files.
  - Risk/Migration: none.

- T434 — Simplified Kanban filters by removing the unused status and overlay filter controls while keeping Epic and Lane filtering, with the remaining filter groups expanded to use the available panel space.
  - Technical: stale saved status/overlay filter preferences are ignored and rewritten without hidden status filtering.
  - Risk/Migration: none.

- T437 — Kanban cards are more compact: the lifecycle status badge (e.g. "Active", "Not started") is removed from per-card display and the lock indicator now sits at the right edge of the card title row.
  - Technical: removed `TaskStatusBadge` from `KanbanCardView` markup only; the title slug expands to fill available row width with text truncation. Lock icon is right-aligned via flex layout. Lane columns, detail-rail status, overlay badges, and tooltip status text are unchanged.
  - Risk/Migration: none.

- T450 / PR #320 — Replaced Cockpit General's Markdown-only read widget with a Largest files read widget that ranks successful read-equivalent file reads by exact byte size across all file types.
  - Technical: Mirrors Largest tool results top-10, total exact size, and size-unavailable semantics for `read` and `hypa_read` activity.
  - Risk/Migration: none.

- T452 — Reduced low-signal RepoHub GUI local validation and CI command output so routine formatter/install/npm wrapper chatter is quieter while validation failures still surface.
  - Technical: adds Prettier cache/warn-level JS formatting scripts, quiet npm script invocations, and no-audit/no-fund npm installs where audit output is not part of validation coverage.
  - Risk/Migration: none.

### Fixed

- T429 — Hardened Cockpit Session compact-row hydration so older activity can expand original content more reliably, with a larger bounded recent-session window before entries are compacted or lazily demounted.
  - Technical: Doubles the Session full-activity, loaded-history, recent-visible, and completed-markdown windows while keeping diff-result retention bounded.
  - Risk/Migration: none.

- T433 — Auto-resolved safe operational harness branch divergence that previously stopped native sync before generated-summary conflict regeneration, and added a temporary toolbar indicator while the harness checkout is ahead or behind `origin/main`.
  - Technical: only operational harness state commits and regenerable generated summaries are eligible; unsafe local commits and mixed conflicts still stop for operator review.
  - Risk/Migration: none.

- T439 — Suppressed scheduled-refresh dirty-checkout rebase cleanup errors until RepoHub exhausts its retry window, then shows actionable primary-checkout guidance.
  - Technical: Narrows the retry suppression to scheduled harness cleanup failures matching dirty-worktree rebase refusal text.
  - Risk/Migration: none.

- T440 — Made the experimental Pi Hypa setting launch new GUI Pi sessions in safe tools mode so multiline shell/heredoc prompts are no longer exposed to Hypa's unsafe normal-shell rewrite path.
  - Technical: the runtime package is still attached without global installs or Pi settings mutation, but GUI-launched Hypa sessions now set `HYPA_PI_MODE=replace` and describe the compatibility tradeoff in App Settings.
  - Risk/Migration: Hypa-enabled GUI sessions use Hypa tool replacements instead of Pi builtin shell/file tools; disable the setting to use the plain Pi builtin tools.

- T444 — Restored Cockpit read widgets, Largest tool results exclusion, and Session tab read-file references for Hypa-enabled Pi sessions (`hypa_read`).
  - Technical: Added shared `isReadEquivalentTool()` predicate in `src/lib/pi.ts` that treats both `read` and `hypa_read` as read-equivalent. Applied to Cockpit General Markdown/Skills&commands read widgets, Largest tool results exclusion, Session tab CLI feed rendering, streaming tool kind detection, and activity-log compaction exact-result-bytes exclusion.
  - Risk/Migration: none.

- T445 — Preserved unsent Cockpit Session Pi input drafts while switching to other Cockpit tabs and returning to the same session.
  - Technical: Drafts now live in session-scoped runtime state owned by the Pi session shell and are cleared on send, explicit clear, and session close.
  - Risk/Migration: none.

- T447 — Restored Cockpit Session tool-call cleanup so completed streamed tool calls collapse into their final summary/result entry instead of leaving the live streaming card expanded in the feed.
  - Technical: Reverted the T436 AI Trace tool-call layout experiment and suppresses stale `tool-call-streaming` entries once a matching completed tool-use/result exists.
  - Risk/Migration: none.

- T448 — Hardened Cockpit Session resume parsing so Pi history files preserve assistant/thinking text and tool calls across camelCase and snake_case Pi/Hypa block shapes.
  - Technical: Durable session activity loading now accepts `toolCall`, `tool_use`, and `tool-call` blocks, recognizes snake_case tool-result IDs/names, and treats text-like `content` fields as assistant/tool-result text when present.
  - Risk/Migration: none.

- T449 — Fixed Cockpit Session live Pi stream rendering and `/resume` picker reliability by preventing Pi RPC event listeners from resubscribing on every streamed chunk.
  - Technical: Stabilized the Pi Harness input-draft setter passed into runtime state so parent draft callback identity changes do not recreate Pi RPC event setter objects and tear down active listeners mid-stream.
  - Risk/Migration: none.

- T451 — Fixed Cockpit AI Trace tool-call Result panels so large results expand within the selected card before their content starts scrolling, while keeping the Input section readable.
  - Technical: keeps bounded Input scrolling and Result expansion scoped to the AI Trace selected tool-call layout so the live Session transcript renderer is unchanged.
  - Risk/Migration: none.

### Removed

- T431 — Removed low-signal Deadline, Last heartbeat, Resume prompt, and Dirty state rows from Cockpit Details and the Kanban card detail surface.
  - Technical: display-only removal at the shared `KanbanTaskDetailContent` layer; scheduler/runtime/parser fields remain unchanged.
  - Risk/Migration: none.

- T442 — Removed the `⌘⇧E` Recent AI messages picker and the standalone Assistant/Thinking message tabs it opened.
  - Technical: dropped the `aiMessagesPickerVisible` / `aiMessagesPickerIncludeThinking` UI prefs, the `aiMessageTabOpened` tabs action, the `ai-message` tab discriminant, the picker modal, the About shortcut row, and the picker-specific CSS. The Cockpit Latest AI browse view, the cockpit activity categories, the `deriveAiSessionContext` helpers, the Pi RPC thinking capture, and the thinking-level settings remain unchanged.
  - Risk/Migration: any operator muscle memory for the `⌘⇧E` shortcut, the Recent AI messages modal, or read-only Assistant/Thinking tabs must move to the Cockpit Latest AI view (⌘5 → AI Trace).

- T454 — Removed the legacy retained command docs for audit, idea, report, and verify from the RepoHub workspace scaffold so newly created workspaces expose only the research and hygiene slash-command docs.
  - Technical: Scaffold harness validation and read-tracking examples now expect the reduced retained command surface.
  - Risk/Migration: Existing workspaces keep their local files until updated manually or through their own workspace maintenance PR.


## 0.1.9 — 2026-06-30

### Added

- T414 — Added an opt-in App Settings toggle that launches new GUI Pi RPC sessions with pinned third-party `npm:@hypabolic/pi-hypa@0.1.6` runtime compression attached.
  - Technical: the default launch path remains `pi --mode rpc`; the experimental path uses runtime `-e` package attachment and skips Hypa's user-level CLI shim install.
  - Risk/Migration: default off; existing sessions are unchanged.

- T416 — Added a Sidebar Diff action for the harness repo that lets operators choose specific changed files, edit the commit message, then commit and push only those selected files.
  - Technical: The selected-file path validates harness-root paths, preserves unselected dirty files, and refreshes repo status plus the selected diff after completion.
  - Risk/Migration: none.

- T419 — Added a macOS `RepoHub Prerequisites.pkg` setup artifact path for installing or launching setup for Git, GitHub CLI, Node/npm, Python 3, and Pi before RepoHub startup checks run.
  - Technical: the release packaging flow can build the prerequisite PKG directly or include it in the verified DMG root as `RepoHub Prerequisites.pkg`.
  - Risk/Migration: authentication and secrets remain operator-owned; run `gh auth login` and Pi `/login` or model setup interactively after installation when readiness checks request it.

- T425 — Added Cockpit Diff syntax highlighting for common code and config files while preserving existing diff coloring, gutters, inline change highlights, and plaintext fallback behavior.
  - Technical: Highlighting is an opt-in render-time path for the Cockpit Diff pane with no new dependency, Redux storage, or retained per-diff cache.
  - Risk/Migration: none.

### Changed

- T430 — Cut RepoHub `0.1.9` with synchronized app/package/Tauri/Cargo metadata, promoted release notes, and a streamlined release handoff.
  - Technical: promotes pending release-note fragments into the published changelog, clears consumed fragments, validates version consistency, and prepares the canonical release asset/checksum flow.
  - Risk/Migration: release signing/notarization status must still be recorded in the GitHub release body.


- T135 — Hardened Kanban task-run prompts so repo-changing sessions make PR-open Review/PR state and durable QA/smoke routing explicit before terminal handoff.
  - Technical: Prompt guidance now calls out the existing transition helper, required PR metadata updates, and the no-noise QA rule for instantaneous local validation.
  - Risk/Migration: none.

- T408 / PR #277 — Cleaned up RepoHub CI workflow warnings by pinning Rust jobs to macOS 15, upgrading coverage artifact actions to Node 24-compatible versions, and removing the preloaded untrusted `aws/tap` before Rust setup.
  - Technical: Preserves the existing fail-closed path classifier and heavy CI job coverage while reducing hosted-runner deprecation/trust noise.
  - Risk/Migration: none.

- T409 — Guided friction-scan task creation now points agents at the canonical task-state friction definition and includes related task-local `friction.md` artifacts in bounded scan evidence.
  - Technical: keeps recommendation-first ranking and E0001 proposal routing while removing the prompt-local partial friction taxonomy.
  - Risk/Migration: none.

- T411 — RepoHub now holds startup on the setup/readiness surface until strict operator-environment checks pass or the operator explicitly continues anyway for the current launch.
  - Startup blockers now include workspace validity, Git/GitHub readiness, Pi CLI/RPC/model readiness, and harness validation, while Python 3, Node.js, and npm are visible warning-only checks.
  - Failed checks remain visible and retryable after continue-anyway instead of being marked healthy.
  - Risk/Migration: partially configured operator environments may require the explicit continue-anyway action until strict readiness checks pass.

- T422 — Changed the macOS install handoff to a one-step `Install RepoHub.pkg` flow that installs RepoHub GUI and runs safe prerequisite setup in the same installer session.
  - Technical: added `scripts/package-unified-installer-pkg.sh` for the unified PKG while retaining the lower-level prerequisite PKG as a support artifact.
  - Risk/Migration: authentication and secrets remain operator-owned; run `gh auth login` and Pi `/login` or model setup interactively after installation when readiness checks request it.

- T423 — Moved the canonical setup guide into the RepoHub source repo and updated setup/release handoff docs around the unified `Install RepoHub.pkg` installer.
  - Technical: adds repo-local `SETUP.md`, routes the release helper body/publish flow to `Install.RepoHub_<version>_<arch>.pkg`, and leaves DMG/prerequisite PKG artifacts as maintainer/support paths.
  - Risk/Migration: normal operators should follow the unified installer flow and use readiness/App Settings for auth, model, and workspace rechecks after install.

- T424 — Sidebar Diff: removed redundant worktree branch slug and visible absolute path from feature-worktree repo groups. The primary label already identifies the repo/worktree; the deduplicated summary keeps file counts, root kind, tracking status, and diff actions.
  - Technical: Conditional logic hides the branch pill for `feature-worktree` roots; the `diff-repo-path` full-`repoRoot` row is removed from all DiffRepoGroup instances.
  - Risk/Migration: none.

- T426 — Startup readiness no longer checks App identity or blocks launch when RepoHub is running from a non-stable app path.
  - Technical: the backend prerequisite report stops emitting `app-identity`, and the startup wizard copy/policy now focus on workspace, Git/GitHub, Pi, and harness readiness.
  - Risk/Migration: Screen Recording/TCC troubleshooting still uses the separate production identity helpers; no action is required for normal startup.

- T427 — Improved Cockpit Details and Kanban card detail readability with clearer label/value hierarchy and more compact handling for noisy run, PR, CI, and branch metadata.
  - Risk/Migration: none.

### Fixed

- T137 — Fixed the Kanban Review/PR transition helper so autonomous PR-open runs remain running instead of being falsely routed to needs-operator when no HITL review gate is selected.
  - Technical: `--phase review-pr` now preserves scheduler run state `running`, while `--phase needs-operator` remains the explicit human-gate path; focused helper and prompt tests cover both paths.
  - Risk/Migration: none.

- T410 — Fixed Cockpit General's Largest tool results widget so compacted older non-read Pi RPC tool results keep exact byte metadata and remain eligible for the session-wide top 10.
  - Technical: stores a tiny exact byte count before result bodies are compacted instead of retaining full historical outputs.
  - Risk/Migration: existing already-compacted results without exact metadata remain unavailable.

- T412 / PR #280 — Suppressed stale red Pi git-sync error toasts for retryable dirty-worktree rebase refusals that RepoHub will retry automatically.
  - Technical: first dirty-rebase turn-done failure is quiet, repeated failures show one auto-dismissing info notice, and successful sync clears the transient episode.
  - Risk/Migration: none; non-transient git failures still surface as persistent errors.

- T415 — Fixed Hypa-enabled Pi RPC sessions so shell commands rewritten through Hypa can find the runtime package's `hypa` binary without requiring a global install.
  - Technical: Hypa-enabled launches prepend Pi's temporary runtime npm `.bin` directory to the child PATH while preserving the default disabled launch path.
  - Risk/Migration: none.

- T421 — Startup readiness continue-anyway now switches cleanly to the app surface instead of leaving the setup wizard over app smoke screenshots.
  - Technical: The render policy hides the readiness wizard once continue-anyway is active while preserving the wizard when no workspace is available.
  - Risk/Migration: none.

### Removed

- T413 — Removed the dead Cockpit → General session-context toolbar so the General tab no longer shows the `Session file path unavailable/loading` fallback widget.
  - Technical: removed `CockpitSessionToolbarModel`, `SessionContextToolbar` component, `sessionToolbar` prop, and `livePiSessionLabel`/`livePiSessionPath` selectors with no remaining readers. The four-quadrant General widget grid layout is unchanged.
  - Risk/Migration: none.


## 0.1.8 — 2026-06-29

### Added

- T395 — Manual New Pi Session now presents optional model and thinking overrides before starting the session, matching the pattern already used by Kanban Start and Create task.
  - The Editor toolbar 🤖 button and ⌘⇧N shortcut open an override dialog instead of starting a session immediately.
  - No override is selected by default; leaving either field unset preserves the saved App Settings default or Pi's own default.
  - Override application failures are non-blocking: the session continues with Pi defaults and a concise warning is shown.
  - Technical: reused the shared `PiSessionOverridesFieldset` component and extended `openPiSession` to accept optional `PiSessionOverrides`.

- T396 — Added restart-persistent App Settings defaults for Kanban Start HITL gate checkboxes.
  - App Settings now includes two Kanban section checkboxes: Default QA manual smoke confirmation gate and Default Review/PR approval before merge gate.
  - When both are off (the default), Kanban Start dialogs remain unchanged — no gates preselected, preserving autonomous end-to-end execution.
  - When a gate default is enabled, the Kanban Start dialog preselects that checkbox on every open while still allowing per-run override.
  - Risk/Migration: none. Existing installs default to both gates off.

- T401 — Added a toolbar network availability indicator for covered RepoHub Git/GitHub outages so background offline failures are visible without repeating persistent error toasts.
  - Technical: covered native harness git sync and CI monitor network failures feed a derived Redux status with periodic recovery clearing.
  - Risk/Migration: none.

### Changed

- T407 — Cut RepoHub `0.1.8` with synchronized app/package/Tauri/Cargo metadata, promoted release notes, and a streamlined release handoff.
  - Technical: promotes pending release-note fragments into the published changelog, clears consumed fragments, validates version consistency, and prepares the canonical release asset/checksum flow.
  - Risk/Migration: release signing/notarization status must still be recorded in the GitHub release body.


- T130 — Updated the Kanban session transition helper so Done transitions sync the task's epic INDEX.md row from checklist state before terminalization.
  - Risk/Migration: no user migration; the helper now fails fast if the harness progress sync step cannot run.

- T397 — Switching between individual Sidebar Pi Sessions rows now preserves the active Cockpit rail tab when Cockpit is already visible.
  - Clicking a different Pi session row while Cockpit is open on Trace, Plan, Diff, Latest AI, General, or Details keeps that rail selected instead of forcing Cockpit back to the Session rail.
  - When Cockpit is hidden/not visible, row clicks keep the previous behavior: reveal Cockpit and land on the Session rail.
  - Explicit launch flows (New Pi Session, Guided Create task, Kanban Start, dev-bridge open-pi-session) still land on Cockpit Session.
  - Risk/Migration: none. The top-level Sidebar Pi Sessions tab remains view-only; no persistent state was added.

- T399 — Replaced the Diff cockpit tab icon `Δ` (Greek uppercase Delta) with `🔺` (Red Triangle Pointed Up) emoji so it visually aligns with the other emoji cockpit tab icons.
  - The Diff tab was the last cockpit tab with a plain-text Unicode icon, making it appear smaller and misaligned compared to the emoji icons used by all other tabs.
  - No tab behavior, ordering, badge functionality, or sidebar Diff icon was affected.
  - Risk/Migration: none.

- T404 — Kanban Resume now opens the resumed Pi session in Cockpit Session and only auto-sends `resume work` when preserved session history indicates continuation is needed.
  - Technical: Gates the continuation prompt on the latest meaningful preserved-session activity while preserving the exact `resume work` input for interrupted/non-assistant histories.
  - Risk/Migration: none.

- T405 — Updated Cockpit General with a compact live-session context toolbar for Pi session label and persisted session path plus a largest exact non-read tool-results widget so operators can quickly spot high-volume Pi RPC tool outputs without duplicating file-read surfaces.
  - Technical: ranks completed non-read tool results only when exact retained content bytes is available; read/file results and unavailable sizes are excluded rather than estimated.
  - Risk/Migration: none.

### Fixed

- T132 — Fixed stale root-level script paths so Kanban task-run prompts, generated-summary sync, and first-run harness validation point at the post-T122 `scripts/agent/` layout instead of the removed root-level `scripts/` paths.
  - Technical: Updated `kanbanDispatcherPrompt.ts` terminal verifier command, `git_ops.rs` `run_sync_progress` caller + report string + test fixture, `prerequisite_ops.rs` harness-validation script path, and `docs/checklist-schema.md`. Focused `kanbanScheduler.test.ts` now asserts the canonical path and rejects the stale root-level verifier path. Backward-compatibility workspace detectors and historical stub-text matchers were intentionally left as fallbacks.
  - Risk/Migration: none. Workspace root detection still accepts older layouts via the existing `scripts/agent`/`.agents/commands`/`scripts/rh-checklist.py` fallback chain.

- T398 — Kanban now offers Resume for dispatcher-managed Review/PR or operator-gate runs when their recorded Pi RPC session is closed/not live, while preserving PR/review context and avoiding false Resume actions for live or terminal runs.
  - Risk/Migration: none.

- T402 — Native harness sync now auto-recovers from safe generated summary drift during primary checkout alignment while preserving local task state.
  - Technical: The resolver restores and regenerates `README.md`, epic `INDEX.md`, and status-only epic `epic.md` changes before continuing fast-forward sync.
  - Risk/Migration: none.

- T406 — Cockpit General now shows every failed tool call retained in the live session activity instead of silently showing only the newest six, while keeping Largest tool results explicitly capped with shown-of-total copy.
  - Technical: Failed tool rows now render the full derived list, and Largest tool results reports top-10 rows as exact shown-of-total when more exact rows are available.
  - Risk/Migration: none.

### Removed

- T400 — Removed the Advanced branch diagnostics section from Kanban and Cockpit task details while keeping the normal review and branch context summary visible.
  - Risk/Migration: none.


## 0.1.7 — 2026-06-24

### Added

- T389 / PR #254 — Added a Cockpit Friction tab after Trace so operators can read task-local `friction.md` findings in the live task cockpit, with an empty state when no findings have been recorded.
  - Technical: Cockpit task-artifact loading and file-watcher refresh now include the active version's optional `friction.md` alongside checklist, trace, and plan.
  - Risk/Migration: none.

### Changed

- T394 — Cut RepoHub `0.1.7` with synchronized app/package/Tauri/Cargo metadata, promoted release notes, and a streamlined release handoff.
  - Technical: promotes pending release-note fragments into the published changelog, clears consumed fragments, validates version consistency, and prepares the canonical release asset/checksum flow.
  - Risk/Migration: release signing/notarization status must still be recorded in the GitHub release body.


- T127 — Guided Create task clarification now distinguishes operator-initiated E0001 harness tasks from auto friction-scan proposals: an operator-initiated E0001 task with a Target layer and preliminary Cost estimate in the plan is created as `🟡 Not started` with no `🔵 Proposed` gate; only friction-scan-surfaced harness findings route to `🔵 Proposed`.
  - Technical: adds an E0001 target-epic distinction bullet to the guided task-creation prompt's ticket-creation behavior, mirrored to focused tests.
  - Risk/Migration: none.

- T364 — Reimagined Cockpit Latest AI as a category-filtered activity browser for assistant messages, thinking, and tool calls while keeping assistant-only as the default.
  - Technical: Adds compact activity-browser derivation, tool-use/result pairing, on-demand compact-entry hydration, and whole-session tool-call counting in Cockpit General.
  - Risk/Migration: none.

- T364 v2 — Moved Cockpit Latest AI category filters down into the browsing controls and removed redundant full-text availability copy.
  - Technical: keeps assistant-only defaults and category counts while colocating filters with Previous/Next/Latest controls.
  - Risk/Migration: none.

- T365 / PR #229 — Cockpit Diff now groups Pi-captured edits by file across the whole active session, with per-file edit navigation and a safe All edits view only when the captured before/after chain can be aggregated truthfully.
  - Technical: Hunk-only Pi tool-result diffs remain individual-edit only; Pi write/new-file and Pi-captured deletion payloads are surfaced in the session-file edit sequence when before/after data is available.
  - Risk/Migration: none.

- T365 — Refined the Cockpit Diff session-file layout so it feels closer to the original side-by-side file list and diff viewer while still grouping edits by file across the full active Pi session.
  - Technical: The Diff panel keeps file-only selection and safe All edits gating; only the session-file navigation presentation was adjusted.
  - Risk/Migration: none.

- T365 — Restored Cockpit Diff to a true left/right layout with session files on the left and the selected diff on the right, while preserving session-level file grouping without per-turn grouping.
  - Technical: The responsive collapse threshold now only switches to one column at narrow/mobile widths.
  - Risk/Migration: none.

- T366 — Added a full-release helper to automate release metadata cuts, release-note promotion, release-body generation, and explicitly gated GitHub release publication.
  - Technical: `scripts/release_full.py` provides dry-run/self-test paths, `cut`, `release-body`, and `publish` subcommands, while keeping PR/CI and publication gates explicit.
  - Risk/Migration: release publication still requires `--execute`; notarization and Developer ID signing remain separate operator-controlled gates.

- T367 / PR #228 — Cockpit General read-widget file/name text now opens the corresponding file in a RepoHub editor tab.
  - Technical: wires Markdown and Skills/commands read rows through the existing in-app `openFile` path while leaving read metadata display-only.
  - Risk/Migration: none.

- T370 — Compacted the state architecture guide so agents can follow Redux/state guardrails with less mandatory reading while routing field-level details to source files.
  - Technical: documents current slice ownership including `ciMonitor`, preserves A13/A14/A14.2/A15 boundaries, and replaces stale high-churn inventories with source-of-truth routing.
  - Risk/Migration: none.

- T371 — Compact the bridge and screenshot smoke reference so agents can find the quick path, command categories, and evidence contract with less duplicated workflow prose.
  - Technical: Preserves the `dev-bridge.md#smoke-evidence-contract` anchor and routes exact command syntax to repo-local scripts.
  - Risk/Migration: none.

- T372 — Compacted the Cockpit task header and Cockpit tab rail so the active tab content area gets more usable vertical space.
  - Technical: CSS-only density pass on `.task-cockpit-surface` (gap 10→6px), `.task-cockpit-header` (padding 10/12→7/10px, radius 12→9px), `.task-cockpit-title` (15px), `.task-cockpit-live-row` (margin-top 6→3px), `.task-cockpit-tabs` (padding/gap 6→4px, radius 12→9px), and `.task-cockpit-tab` (min-height 30→26px, padding 5/10→3/8px, gap 6→4px, radius 9→7px). No JSX, tab order, labels, icons, ARIA/pressed, Diff badge, or task action changes.
  - Risk/Migration: none.

- T374 — Sidebar numeric shortcuts `⌘1`–`⌘4` now toggle expand/collapse: they reveal and select the requested tab when the Sidebar is collapsed, switch tabs when it is visible on a different tab, and collapse the Sidebar when the requested tab is already active.
  - Technical: `useAppLifecycle.ts` reads `uiPrefs.sidebarView` and `uiPrefs.sidebarHidden` and dispatches `sidebarViewChanged`/`sidebarHiddenSet`; About dialog shortcut wording updated from "Show Sidebar …" to "Toggle Sidebar …".
  - Risk/Migration: none.

- T375 — Guided task creation now tells agents to keep the detailed task contract in `plan.md` and keep `checklist.md` focused on concise execution state.
  - Technical: Adds shared prompt-template guidance and regression coverage across existing-epic guided task categories.
  - Risk/Migration: none.

- T376 — Guided friction-scan task creation now asks agents to rank actual scan findings before creating the highest-value follow-up task.
  - Technical: Scanner/tooling follow-ups are now explicitly conditional on evidence that scan tooling is the primary blocker.
  - Risk/Migration: none.

- T380 — Polished the Editor toolbar Create task control with a plus-in-box icon and made manual New Pi Session launches land in Sidebar Pi Sessions while opening Cockpit Session.
  - Technical: Applies only to explicit toolbar and `⌘⇧N` user gestures; passive Pi/session events remain data-only.
  - Risk/Migration: none.

- T381 — Compacted the agent task-workflow and codebase guides so RepoHub maintainers can load the required safety guidance with less duplicated prose.
  - Technical: Routes volatile CI, smoke, release-note, and Kanban source-map details to the canonical docs, scripts, and source directories instead of duplicating per-file inventories.
  - Risk/Migration: none; documentation-only change.

- T384 — Renamed the Cockpit AI activity tab from "Latest AI" to "AI Trace" (title-case, matching sibling tabs like Session, General, Diff) and updated the in-tab heading from "Latest AI message" to "AI Trace" for consistency.
  - Technical: Pure visible-copy change to `src/surfaces/TaskCockpitPane.tsx`; no behavior, state, or layout changes.
  - Risk/Migration: none.

- T390 — Updated RepoHub GUI resource awareness for the AGENTS.md harness layout.
  - Technical: Workspace validation, Kanban/guided-task prompts, read tracking, and retained command-doc autocomplete now use `AGENTS.md`, `.agents/skills/**`, and `.agents/commands/**` as canonical resources while treating legacy Claude paths as historical compatibility reads.
  - Risk/Migration: Workspaces should use the AGENTS.md/.agents layout from the T124 harness migration; Claude-only workspace markers are no longer accepted as current RepoHub configuration.

### Fixed

- T377 / PR #242 — Suppressed one-off harness cleanup `.git/index.lock` contention errors and now shows a brief informational retry notice only when the lock persists.
  - Technical: narrows suppression to the harness cleanup path and keeps non-lock Git cleanup failures persistent and actionable.
  - Risk/Migration: none.

- T378 — Guided Create task sessions no longer show unrelated existing task artifacts in Cockpit when duplicate scans or prompt context mention prior tasks.
  - Technical: guided-create Pi RPC sessions now bypass heuristic task inference and live `.lock` activation unless an explicit task context is present.
  - Risk/Migration: none.

- T379 — Stabilized the Cockpit Latest AI footer while browsing tool calls, remembered Latest AI category filters when returning to Cockpit, and expanded tool-call/read details by default.
  - Technical: Latest AI now uses a dedicated scroll body above its footer, stores category filter intent in session-scoped UI preferences, and opts into expanded tool content without changing the Session feed defaults.
  - Risk/Migration: none.

- T382 — Suppressed one-off harness cleanup `Primary checkout has N unpushed commit(s)` guard errors and now shows a brief informational retry notice only when the condition persists across consecutive cleanup attempts.
  - Technical: generalizes the T377 transient harness-cleanup episode classifier to also cover the primary-checkout unpushed-commit guard from `align_primary_main_to_origin_preserving_worktree`; first matching failure is quiet, a consecutive matching failure shows one auto-dismissing info toast, success resets the episode. Backend refusal to move `main` over local commits is unchanged; non-matching cleanup failures remain persistent actionable errors.
  - Risk/Migration: none.

- T383 — Updated guided task-creation and cockpit command-read references to the canonical `/rh-task-state` workflow after the old task-state command name was retired.
  - Technical: Refreshes prompt wording and command-read fixtures without adding compatibility migration logic.
  - Risk/Migration: none.

- T387 — Restored Cockpit Session compact-entry expansion for resumed Pi sessions so older assistant, thinking, tool-input, and tool-result rows can hydrate original content from the durable session file when available.
  - Technical: refreshes compact hydrate references from the loaded Pi session history after resumed-session turns without retaining full historical bodies in Redux.
  - Risk/Migration: none.

- T392 / PR #255 — Guided Create task clarification sessions now preread the current RepoHub task workflow skill docs instead of retired task command files.
  - Technical: updates the prompt’s task-creation and friction-routing guidance to reference `.claude/skills/rh-task/*` docs and E0001 proposal routing.
  - Risk/Migration: none.

- T393 — Updated harness workspace detection so the current restructured layout with `AGENTS.md` and `scripts/agent/` is accepted without requiring legacy root `CLAUDE.md` or `.claude/commands/` markers.
  - Technical: aligns production/dev launch helpers, worktree/process utilities, and workspace setup validation with current and legacy marker sets.
  - Risk/Migration: legacy `CLAUDE.md` / `.claude/commands/` workspaces remain accepted for compatibility.

### Removed

- T362 — Removed the Pi questionnaire widget's Open in dialog affordance so questionnaire and confirmation prompts stay inline in the Cockpit Session surface.
  - Technical: Removes the unused questionnaire modal path while preserving inline answer, Other, confirm, and comment submissions.
  - Risk/Migration: none.

- T386 — Removed the side-by-side "split" markdown editor mode; markdown files now offer only Source and Preview modes.
  - Technical: Dropped the `MarkdownMode` `"split"` literal, the editor-to-preview scroll-sync handler, the `.markdown-layout.split` CSS, and the `isMarkdownSplitMode` helper. Per-tab preview scroll restore is preserved.
  - Risk/Migration: none. Markdown mode state is session-scoped (the tabs slice is not persisted to localStorage) and the narrowed `MarkdownMode` type prevents new `"split"` dispatches at compile time.


## 0.1.6 — 2026-06-22

### Added

- T341 — The guided Create task dialog now offers optional per-session model and thinking-level overrides, matching the Kanban Start task behavior.
  - Optional model picker and thinking-level selector default to no override; the saved App Settings default model/thinking still applies when no explicit override is chosen.
  - Selected overrides apply only to the Create task clarification Pi session (before the initial prompt) and never to the created task ticket or future runs.
  - Technical: Extracted a shared `PiSessionOverridesFieldset` + `PiSessionOverrides` type reused by both Create and Start dialogs; `startGuidedCreateTaskSession` mirrors Kanban Start override-or-default ordering. Load/apply failures are non-fatal and surface a concise warning.
  - Risk/Migration: none. Start task runtime semantics are unchanged; the Start override UI is compacted but behavior-preserving.

- T347 — Added a Cockpit Details tab that shows the live task with the same task-first detail content used by the Kanban detail rail.
  - Technical: extracts shared Kanban task detail content so Cockpit and Kanban reuse one renderer for status, handoff, PR/CI, branch, evidence, and transition/action sections.
  - Risk/Migration: none.

### Changed

- T363 — Cut RepoHub `0.1.6` with synchronized app/package/Tauri/Cargo metadata, promoted release notes, and a full GitHub release/DMG handoff.
  - Technical: promotes pending release-note fragments into the published changelog, clears consumed fragments, validates version consistency, and records the canonical release asset checksum.
  - Risk/Migration: release build signing/notarization status is recorded in the GitHub release body.

- T329 — Refreshed the agent codebase guide so source/module routing matches the current RepoHub GUI layout.
  - Technical: Updated the compact frontend and Rust module maps for current `src/` and `src-tauri/src/` directories.
  - Risk/Migration: none.

- T340 — App Settings now has a restart-persistent **Default Pi thinking level** preference, applied to fresh GUI-launched Pi sessions (manual Pi Harness, guided task creation, and Kanban Start) when no explicit per-run thinking override is selected.
  - Technical: Added a GUI-local `defaultPiThinkingLevel` field to `uiPrefsSlice` (persisted via localStorage, `null` = Use Pi default), selectors, a shared `applyDefaultPiThinkingLevelPreference` helper, an App Settings row with Choose/Use Pi default actions, and default application at the three fresh-session launch paths. Explicit Kanban Start per-run thinking override still wins; Kanban Resume is unchanged. Choices load from Pi `thinkingLevels` with a safe fallback list. The Pi session Settings modal is unchanged.
  - Risk/Migration: none. Operators who clear the preference get Pi's configured/default behavior as before. Note: Pi's own `set_thinking_level` command persists `defaultThinkingLevel` to `~/.pi/agent/settings.json`, so a per-run override can still leak into Pi's global default when no GUI default is set; a complete leak fix requires upstream Pi support and is tracked as a follow-up outside this task's GUI-local boundary.

- T342 — Guided task creation now instructs the agent to run a bounded duplicate/overlap lookup against the target epic's `INDEX.md` instead of loading the full epic index into context, reducing redundant context reads during task-creation sessions while preserving duplicate/overlap detection.
  - Technical: Replaced the mandatory full `INDEX.md` preread and the "Read for task lookup" hint in `buildGuidedCreateTaskPrompt` with bounded grep/scan instructions; `epic.md` remains a required preread.
  - Risk/Migration: none.

- T343 / PR #206 — Refreshed public/operator docs positioning to reflect the accepted product pitch ("Kanban + Cockpit for Agentic Coding").
  - README reframed: RepoHub is positioned as the operator layer for agentic coding, with a product-positioning section naming Kanban, guided task creation, autonomy/HITL gates, the live cockpit, worktree parallelism, and the local-first data-trust boundary (no database, no cloud, no telemetry).
  - Added `docs/product-overview.md` (product positioning, five-step product loop, features, operator UI flow for selecting a task and choosing autonomy/HITL, data-trust boundary), linked from the README Docs table.
  - `docs/repohub-gui-overview.md` now points to the product overview; kept agent-quickstart-scoped.
  - Risk/Migration: docs-only; no product code, behavior, install, or build changes.

- T348 — Kanban task-run sessions now receive a PR-first terminal handoff contract so the final operator summary starts with a pull-request link or an explicit no-PR rationale.
  - Technical: adds dispatcher prompt wording and scheduler metadata guardrails for succeeded terminal evidence.
  - Risk/Migration: none.

- T349 — Moved Pi session navigation into a new Sidebar Pi Sessions tab, docked the full Pi Harness in the first Cockpit Session tab, added an Editor toolbar New Pi Session action with `⌘⇧N`, and remapped Cockpit/Kanban shortcuts to `⌘5`/`⌘6`.
  - Technical: the old bottom Pi panel and persisted panel-height preference were removed; Pi session shell state now feeds the Sidebar list, Cockpit harness dock, toolbar action, and dev bridge from one shared frontend seam.
  - Risk/Migration: operators should use Sidebar `⌘4` for Pi session selection and Cockpit `⌘5` for the full live harness view.

- T351 — Matched the optional Pi session Thinking override to the Model picker in guided Create task and Kanban Start.
  - Technical: The shared override fieldset now uses the same picker-button pattern, selected/default state, and clear action for Thinking while keeping overrides per-session only.
  - Risk/Migration: none.

- T352 — Task-started Pi sessions now land directly in Sidebar Pi Sessions and Cockpit Session after guided Create task or Kanban Start launches.
  - Technical: The explicit launch thunks switch Sidebar/Cockpit UI state only for user-started task sessions while preserving passive registration, manual Pi session, and Kanban Resume behavior.
  - Risk/Migration: none.

- T355 — The top-level Sidebar Pi Sessions tab now switches only the sidebar view; it no longer opens Cockpit Session or changes the active cockpit/editor/live-session state just because a live Pi session exists.
  - Technical: individual Pi session row clicks and explicit task-start launches still open Cockpit Session.
  - Risk/Migration: none.

- T358 — Cleaned up shared Kanban/Cockpit task details by removing low-signal “What's left”, “Summary source”, and “Open cockpit” items while keeping task-file actions available.
  - Technical: Applies through the shared Kanban detail renderer used by both the card detail rail and Cockpit Details tab.
  - Risk/Migration: none.

- T359 — Guided Create task sessions now create existing-epic task tickets immediately after the task contract is complete, without a redundant final approval prompt.
  - Technical: Keeps clarification questionnaires and blocker handling for missing details, duplicate uncertainty, policy gates, helper failures, and unresolved assumptions.
  - Risk/Migration: none.

- T361 — Featured the Cockpit and Kanban toolbar controls with persistent `⌘5` and `⌘6` shortcut badges so the main surfaces are easier to discover.
  - Technical: keeps existing toolbar placement, shortcut mappings, and open-only behavior while updating the control rendering and focused tests.
  - Risk/Migration: none.

### Fixed

- T330 — Clicking the harness/control CI indicator in the editor toolbar now opens the expected GitHub Actions destination in the system browser instead of doing nothing.
  - Technical: Replaced the runtime no-op `window.open` click handler with the app-supported `@tauri-apps/plugin-opener` `openUrl` path used by other external-link surfaces. Navigation target model (current run vs repository Actions vs inert) is unchanged.
  - Risk/Migration: none.

- T353 — Sidebar Pi Sessions row clicks now open the corresponding Cockpit Session view for the clicked Pi session.
  - Technical: keeps passive Pi RPC/file-watcher events out of UI intent while routing explicit row clicks through the existing cockpit visibility, rail, and live-session actions.
  - Risk/Migration: none.

- T356 — Resuming a Pi session with a recognizable RepoHub task reference now populates the live Cockpit task tabs for that task without changing sidebar/task selection or sending an automatic follow-up prompt.
  - Technical: adds validated task-reference inference for manual `/resume` and preserves explicit Kanban Resume task context.
  - Risk/Migration: none.

- T357 — Fixed Sidebar Pi session row clicks so they reveal Cockpit Session for the clicked session even when Kanban or another editor surface is currently visible.
  - Technical: records repeated tab activation requests so idempotent Cockpit activations can clear the Kanban overlay without making the top-level Pi Sessions tab auto-open Cockpit.
  - Risk/Migration: none.

- T360 — Made the live Cockpit toolbar button and ⌘5 shortcut open Cockpit idempotently instead of hiding it or restoring a previous editor tab.
  - Technical: Adds a dedicated open-only Cockpit user-intent path while preserving the internal dev-bridge toggle path.
  - Risk/Migration: none.

### Security

- T338 — Patched Monaco's transitive DOMPurify dependency to clear production npm audit findings.
  - Technical: keeps `monaco-editor` on the current latest release and uses a narrow npm override for DOMPurify `3.4.11` until Monaco publishes the patched transitive dependency directly.
  - Risk/Migration: none.


## 0.1.5 — 2026-06-19

### Added

- T300 — Added an App Settings default Pi model preference for fresh GUI-launched Pi sessions and made the Kanban Start model override picker filterable for large model lists.
  - Technical: The GUI-local default is validated against available Pi models before launch; unavailable saved defaults fall back to Pi default without sending stale `set_model` commands.
  - Risk/Migration: none.

- T312 — Added automatic Kanban PR CI monitoring so failing checks on tracked task branches are surfaced in the board/detail UI while RepoHub is open.
  - Technical: polls recorded task PRs through the backend GitHub CLI path and stores transient normalized CI state in Redux without writing routine poll results back to task files.
  - Risk/Migration: requires authenticated GitHub CLI access for live CI status; unauthenticated/offline states show as monitor unavailable.

- T314 — Moved CI health monitoring into a backend-owned scheduler and added Kanban workspace health surfacing for `km-repo-tasks` harness/control GitHub Actions failures alongside task PR CI badges.

- T315 — Added an `improve documentation` Create task quick template so operators can launch compact docs-drift and documentation-improvement clarification sessions from RepoHub.
  - Technical: Extends the guided task creation template list, keeps prompt guidance selected-epic/repo generic, and adds focused coverage for validation/modal rendering.
  - Risk/Migration: none.

### Changed

- T316 — Cut RepoHub `0.1.5` with synchronized app/package/Tauri/Cargo metadata, promoted release notes, and a verified GitHub release DMG handoff.
  - Technical: promotes pending release-note fragments into the published changelog, clears consumed fragments, validates version consistency, and standardizes the release asset checksum.
  - Risk/Migration: release build is locally Apple Development signed; notarization is not performed in this cut.

- T108 — Clarified Kanban dispatcher prompts around the unified run contract, selected HITL gates, and safe PR merge sequencing.
  - Technical: Treats ordinary checked PR merges separately from protected-branch bypass/direct-push gates and reminds agents to preserve E0006 approval policy.
  - Risk/Migration: none.

- T302 — First-run setup now explains GitHub SSH and macOS keychain access in plain language instead of showing raw SSH errors or unexplained keychain prompts.
  - The GitHub SSH check classifies precise states (key not authorized, network/timeout) with state-specific guidance and a relevant Copy fix; raw command output is tucked behind a collapsible "Raw command output" disclosure.
  - A new read-only "GitHub keychain access" card explains the `git-credential-osxkeychain` macOS prompt and that choosing "Always Allow" is safe.
  - Technical: setup prerequisite checks are hardened non-interactive (`GIT_TERMINAL_PROMPT=0`, `GCM_INTERACTIVE=never`) and never read keychain secrets or perform network credential lookups.
  - Risk/Migration: none.

- T308 — Added a verified release/local-beta DMG packaging helper that builds DMGs from the installed signed app, validates mounted-app signature/version, and prints canonical artifact/checksum handoff details.
  - Technical: local beta builds can use temporary prerelease versions such as `0.1.5-b01` without creating tags, GitHub releases, uploads, or persisted version-file changes.
  - Risk/Migration: public no-warning distribution still requires Developer ID Application signing and Apple notarization.

- T310 — Cockpit Latest AI now supports in-tab Previous/Next browsing while staying pinned to the newest AI message by default.
  - Technical: Browsing follows the existing assistant-first, thinking-fallback message scope and keeps streaming latest content in plain-text mode.
  - Risk/Migration: none.

- T311 — Cockpit General read widgets now show compact total-size badges and byte-based row size labels instead of character-count wording.
  - Technical: derives total and row labels from existing exact read-size metadata, preserving explicit unavailable-size suffixes.
  - Risk/Migration: none.

- T317 — Moved harness/control CI health from the large Kanban-board banner into a compact editor-toolbar indicator next to Memory.
  - Technical: The toolbar indicator reuses existing workspace CI monitor state and preserves task-specific PR CI cards/detail surfaces.
  - Risk/Migration: none.

- T321 — Reduced unnecessary CI load by letting docs-only and release-note-only pushes skip the heavy RepoHub GUI CI jobs while preserving full CI for source, workflow, dependency, script, config, and mixed changes.
  - Technical: adds a fail-closed changed-file classifier and release-note fragment validation path to the CI workflow.
  - Risk/Migration: ambiguous or unknown changed-file states still run full CI.

- T322 — Reorganized the Editor toolbar so Cockpit appears before Kanban and Dictation is grouped with App Settings/About.
  - Technical: Preserves existing toolbar actions, shortcuts, Filters visibility, CI indicator, and Memory placement.
  - Risk/Migration: none.

- T323 — Cockpit General read widgets now keep file names and paths on the left with read/type/size indicators aligned on the right, making Markdown and Skills & commands rows easier to scan.
  - Technical: Applies a shared two-region row structure and truncation styling to both read widgets while preserving existing read counts, size labels, totals, and classification logic.
  - Risk/Migration: none.

- T324 — Made the empty chrome beside the macOS window controls draggable while tightening the sidebar's top spacing.
  - Technical: adds an invisible Tauri drag-region target next to the native traffic-light cluster and keeps the existing top drag strip.
  - Risk/Migration: none.

### Fixed

- T304 — RepoHub now remembers the selected km-repo-tasks workspace across launches, so a fresh install no longer keeps asking you to choose it or fails with "Could not resolve km-repo-tasks workspace root" after startup.
  - Technical: The validated selection is persisted to the app-support directory and hydrated by the backend workspace resolver after the `KM_REPO_TASKS_ROOT` override but before directory/exe/default discovery. The startup harness git cleanup is now gated on an existing workspace so it no longer fires (and errors) before a workspace is selected. App Settings gains a "Change workspace" action to reset the selection.
  - Risk/Migration: none. `KM_REPO_TASKS_ROOT` still works as an authoritative override.

- T305 — Prevent malformed Pi RPC tool-call streaming chunks from surfacing as visible JSONL parse errors in live Pi sessions.
  - Technical: malformed `message_update` / `toolcall_delta` JSON is treated as an internal skipped streaming update while non-streaming malformed JSON still reports parser errors.
  - Risk/Migration: none.

- T306 — Fixed Kanban Resume task run so the preserved Pi session waits for the session-switch response before sending the exact `resume work` prompt, allowing the resumed run to continue without manual re-entry.
  - Technical: the Resume thunk now waits for the Pi RPC `resume_session`/`switch_session` response before dispatching prompt input.
  - Risk/Migration: none.

- T307 — Scheduled/startup harness git refresh now also pulls origin/main and refreshes the workspace summary, so Kanban cards reflect remote `kanban.json`/checklist updates in clean fresh-install workspaces without waiting for a Pi session.

- T309 — Fixed native harness sync so a primary checkout fast-forward materializes files added upstream instead of showing phantom local deletes.
  - Technical: replaced mixed-reset alignment with safe fast-forward alignment that refuses unsafe local overlaps with an actionable warning.
  - Risk/Migration: none.

- T313 — Native RepoHub git sync now automatically regenerates safe generated-summary conflicts before surfacing a sync failure.
  - Technical: deterministic resolver is limited to `README.md`, `epics/*/INDEX.md`, and status-only `epics/*/epic.md`; unsafe task/source/content conflicts still stop with details.
  - Risk/Migration: none.

- T318 — Made CI monitoring use RepoHub's shared executable resolver so installed-app launches can find GitHub CLI outside the inherited app PATH, and replaced raw `gh` spawn failures with install/auth guidance.
  - Technical: CI monitor `gh pr view` and `gh run list` calls now use the shared resolver plus augmented PATH/non-interactive child environment; setup warnings also identify off-PATH `gh` installs.
  - Risk/Migration: GitHub CLI remains optional for first setup, but live PR/CI monitoring still requires `gh auth login`.

- T319 — RepoHub now auto-recovers safe behind-and-dirty harness sync states instead of repeatedly warning that native pull was skipped because files are dirty.
  - Technical: Startup and scheduled harness sync fast-forward `origin/main` when Git can preserve local dirty files, regenerate safe generated summaries, and keep `repos/**` excluded.
  - Risk/Migration: True overwrite risks, local commits, non-`main` states, and content conflicts still stop with actionable diagnostics.

- T320 / PR #186 — Fixed a markdown editor lifecycle race that could save an editable project Markdown file as empty when switching between source, preview, and split modes.
  - Technical: preview-only mode now releases Monaco editor state explicitly, clears stale editor handles before later autosave/preview snapshots, and preserves intentional all-content deletions.
  - Risk/Migration: none.

- T325 — Fixed the compact harness/control CI toolbar indicator so active CI opens the current run, completed CI opens the repository Actions page, and unknown repositories stay visibly inert.
  - Technical: Derives the navigation target from the existing workspace CI monitor record without changing backend polling or stored CI state.
  - Risk/Migration: none.

- T326 — Hid remote-published task-creation stubs from Kanban until the ticket is finalized, and blocked Start task actions for unfinalized stubs.
  - Technical: workspace scans expose a task creation state derived from the checklist marker or known stub placeholders; Kanban and dispatcher eligibility treat legacy markerless tasks as finalized.
  - Risk/Migration: existing tasks without the new marker remain visible/runnable unless they match the known helper stub placeholder text.

- T327 — Made Cockpit → Latest AI completed messages use the same safe clickable link behavior as Pi activity output, including raw URLs, Markdown links, and workspace/file links while keeping unsafe links inert.
  - Technical: reuses the Pi activity markdown renderer for completed Latest AI content while preserving the existing plain streaming preview.
  - Risk/Migration: none.

## 0.1.4 — 2026-06-18

### Added

- T292 — Added optional model and thinking-level overrides to Kanban Start task so operators can choose per-run Pi session settings while leaving Pi defaults unchanged by default.
  - Technical: Start now launches the Pi RPC session without an initial prompt, applies selected overrides before sending the canonical Kanban prompt, and falls back to defaults with an operator-visible warning if an override command fails.
  - Risk/Migration: none.

- T296 — Added a Files sidebar context-menu action to open files with the operating system's default app without changing normal RepoHub tab-opening behavior.
  - Technical: Reuses the existing validated workspace default-app open command through a typed thunk; the dev smoke bridge can now dispatch context-menu events for this menu flow.
  - Risk/Migration: none.

- T298 — Native harness/control git sync now also runs on a minimum scheduled opportunity about once per minute while RepoHub is open and a workspace is loaded, so local harness state stays fresh with GitHub/origin without waiting for a file edit or Pi lifecycle trigger.
  - Technical: a 60-second interval reuses the existing safe native harness git cleanup thunk, gated on native sync enabled, a loaded workspace root, no sync in flight, and a 60-second skip window after any relevant cleanup or Pi turn-done flush attempt. Exclusions and dirty/conflict skip-and-notify safety are unchanged.
  - Risk/Migration: none.

### Changed

- T301 — Cut RepoHub `0.1.4` with synchronized app/package/Tauri/Cargo metadata, promoted release notes, and a published GitHub release/DMG handoff.
  - Technical: promotes the pending task fragments into the published changelog, clears consumed fragment files, validates version consistency, and standardizes the release asset checksum.
  - Risk/Migration: release build is locally Apple Development signed; notarization is not performed in this cut.

- T287 — Redesigned the first-run setup wizard so workspace connection, Pi readiness, and prerequisite checks read as a coherent onboarding flow instead of a dense stacked-card layout.
  - Technical: adds a polished setup shell with hero/stepper, prioritizes the workspace action, keeps Pi readiness visible, and collapses verbose passed-check command details by default.
  - Risk/Migration: none.

- T289 — Polished the first-run setup wizard so its workspace, prerequisite, and Pi readiness panels match RepoHub GUI's compact dark app styling more closely.
  - Technical: reuses existing app surface, border, accent, and status tokens in the wizard CSS without changing setup semantics or smoke selectors.
  - Risk/Migration: none.

- T290 / PR #156 — Split the required RepoHub GUI agent overview into a compact quickstart plus deeper codebase and task-workflow references so coding sessions can load the hot-path guidance without losing guardrails.
  - Technical: keeps `docs/repohub-gui-overview.md` as the required preread/router and moves detailed ownership/workflow guidance into `docs/agent-codebase-guide.md` and `docs/agent-task-workflow.md`.
  - Risk/Migration: existing overview links remain valid.

- T293 — Renamed current app-visible and current documentation branding from “RepoHub GUI” to “RepoHub” while preserving compatibility-sensitive package, bundle, path, and release-asset identifiers.
  - Risk/Migration: The installed bundle remains `RepoHub GUI.app` and technical identifiers such as `repohub-gui` stay unchanged.

- T294 — Kept the App Settings Close action visible while settings content scrolls, so operators can dismiss the modal without scrolling to the bottom.
  - Technical: App Settings now scrolls its content body separately from the existing footer action row.
  - Risk/Migration: none.

- T295 — Polished App Settings and Pi model/settings picker dialogs with compact RepoHub-styled hierarchy, spacing, row cards, and focus states.
  - Technical: updates shared Pi picker dialog styling and accessibility while preserving selection, filtering, toggle, backdrop, and Escape-close behavior.
  - Risk/Migration: none.

- T297 — Unified dialog action rows so modal buttons use consistent bottom-right placement across RepoHub dialogs.
  - Technical: Adds shared modal action styling and applies it to picker, questionnaire, and Kanban dialog footers while preserving existing sticky settings/about footer behavior.
  - Risk/Migration: none.

- T299 — Updated the Cockpit General tab to show Markdown file reads while moving Latest AI message into its own full-size Cockpit tab after Diff.
  - Technical: Markdown reads exclude skill and slash-command docs and reuse read-size metadata from Pi RPC activity.
  - Risk/Migration: none.

## 0.1.3 — 2026-06-17

### Added

- T260 — Added a Pi RPC status-bar thinking-level indicator so operators can see the active thinking level and click it to open the existing Pi settings.
  - Technical: fetches settings on Pi connection, derives the compact `Think: <level>` badge from `settingsData.thinkingLevel`, and keeps the badge hidden until the value is known.
  - Risk/Migration: none.

- T262 — Added `⌘1`, `⌘2`, and `⌘3` shortcuts for switching the Sidebar between Tasks, Files, and Diff, with visible tab hints and About dialog documentation.
  - Technical: Shortcuts are command-only global capture gestures so they work while inputs or the Pi prompt are focused, and the Diff shortcut preserves the existing guarded cleanup path.
  - Risk/Migration: none.

- T264 — Added on-demand expansion for compacted Pi RPC activity-feed entries so older assistant, thinking, tool-use, and tool-result rows can show their original content without keeping full histories in memory by default.
  - Technical: compact rows now carry durable Pi session JSONL references, hydrate a single targeted entry through a Tauri command, and cache hydrated content in the current GUI session.
  - Risk/Migration: older compact rows without durable hydrate metadata remain compact and show an unavailable state instead of guessing.

- T266 — Added a first-run workspace setup wizard so a newly installed RepoHub GUI can guide operators to select an existing `km-repo-tasks` checkout or review a safe clone command instead of showing only passive workspace-unavailable errors.
  - Technical: adds workspace validation/setup Tauri commands, runtime workspace selection, guarded clone planning/execution, frontend service wrappers, and a wizard overlay that appears only when no workspace summary is loaded.
  - Risk/Migration: existing valid workspace launches continue to open the normal app; `git clone` runs only from the explicit confirmation step showing remote, target path, and command.

- T267 — Added first-run prerequisite check cards so setup can show actionable Git, GitHub SSH, GitHub CLI, Pi CLI, app identity, and harness validation status with retry, copy-fix, docs, and setup-log guidance.
  - Technical: adds a bounded non-interactive Tauri prerequisite check command and extends the workspace setup wizard with required-vs-warning result groups.
  - Risk/Migration: checks are read-only; the existing explicitly confirmed workspace clone remains the only mutating wizard action.

- T268 — Added a Pi readiness panel in first-run setup and App Settings so operators can see Pi CLI, RPC, model/auth, default-model, and safe next-action status before starting an AI session.
  - Technical: runs bounded read-only checks, including an offline/no-resource Pi RPC `get_available_models` request, without writing Pi global secrets or config.
  - Risk/Migration: none.

- T270 — Added first-run wizard smoke coverage and bridge helpers so setup wizard states can be tested repeatably without mutating real workspaces or Pi global config.
  - Technical: adds a `set-input-value` dev-bridge command, a non-mutating `scripts/smoke_first_run_wizard.sh` helper, focused wizard/Pi readiness Vitest coverage, and dev-bridge smoke documentation.
  - Risk/Migration: none.

- T276 — Added a RepoHub GUI dev-process audit and cleanup helper so stale smoke/dev process groups can be inventoried and safely stopped without broad `pkill` patterns.
  - Technical: groups npm/Vite/esbuild/Tauri dev processes by process group, preserves production, IDE language-server, current-task, locked, and non-closed task groups, and requires explicit `cleanup --execute` before sending TERM to stale PIDs.
  - Risk/Migration: cleanup remains conservative and refuses ambiguous groups; operators should review inventory output before executing cleanup.

### Changed

- T286 — Cut RepoHub GUI `0.1.3` with synchronized app/package/Tauri/Cargo metadata, promoted release notes, and a published GitHub release/DMG handoff.
  - Technical: promotes the pending task fragments into the published changelog, clears consumed fragment files, validates version consistency, and standardizes the release asset checksum.
  - Risk/Migration: release build is locally Apple Development signed; notarization is not performed in this cut.

- T257 — Questionnaire dialogs can now show a requirement-specific title from RepoHub questionnaire protocol blocks while the inline activity feed label remains generic.
  - Technical: Adds an optional `title` field to `repohub-questionnaire` payload parsing and guided Create task prompt guidance.
  - Risk/Migration: Backward compatible; questionnaires without a title continue to show `Questionnaire`.

- T259 — Grouped the Kanban Filters toolbar action directly with `+T` Create task so task creation and board filtering controls sit together in the Editor toolbar.
  - Technical: preserves the existing Kanban-only visibility, filter toggle state, ARIA contract, and filter panel behavior while changing only toolbar placement/grouping.
  - Risk/Migration: none.

- T265 — Made RepoHub GUI release downloads discoverable from normal operator docs and the About dialog, with a standard latest-release link, DMG filename convention, checksum verification guidance, and release-publication runbook steps.
  - Technical: standardizes uploaded DMG assets as `RepoHub.GUI_<version>_aarch64.dmg` and records `sha256` in the GitHub release body while preserving operator gates for tags, release publication, notarization, and broad distribution.
  - Risk/Migration: existing releases remain usable; future releases should include the standardized checksum/download block.

- T271 — Modal dialogs now close with Escape, covering Create task, About, App Settings, and Pi session Settings while preserving existing button and backdrop behavior.
  - Technical: Adds a shared modal Escape-close hook used by the affected dialogs.
  - Risk/Migration: none.

- T272 — Made the About dialog more compact so its build, workspace, shortcut, link, and diagnostic details fit better in the normal app window.
  - Technical: compacts the About-only layout, keeps the sticky Close/Copy diagnostics footer, and collapses diagnostics by default behind an explicit View diagnostics control.
  - Risk/Migration: none.

- T274 — Simplified Kanban `Resume task run` so resumed Pi sessions receive only the short `resume work` input instead of a full dispatcher-context prompt.
  - Technical: Preserves the existing preserved-session switch and task/run writeback while trimming the actual Pi input and regression-covering the exact message.
  - Risk/Migration: none.

- T275 / PR #137 — Added a confirmation-style RepoHub questionnaire convention so final Pi clarification confirmations can be completed with a Confirm button or a typed change request instead of manual CLI confirmation text.
  - Technical: reuses `type: "repohub-questionnaire"` with `style: "confirmation"`, sends the canonical confirmation line on Confirm, sends typed comments as normal Pi input, and updates guided Create task final-ticket prompt guidance to use the convention.
  - Risk/Migration: none.

- T277 / PR #141 — Renamed the Create task modal primary action to `Proceed` while keeping the existing guided Pi clarification flow.
  - Risk/Migration: none.

- T279 — Replaced the Sidebar Tasks, Files, and Diff tab text labels with compact icons while keeping the visible `⌘1`, `⌘2`, and `⌘3` shortcut hints.
  - Technical: Button titles and accessible names still expose the full tab labels and shortcut text, and Diff activation continues to use the existing guarded cleanup path.
  - Risk/Migration: none.

- T281 — Split the Cockpit General tab's Latest AI message counter into separate `Assistant N` and `Thinking N` tags so operators can distinguish captured assistant output from thinking context at a glance.
  - Technical: derives both counts from the existing AI session message context without changing latest-message preview selection or AI-message picker behavior.
  - Risk/Migration: none.

- T283 / PR #148 — Remapped the Cockpit shortcut to ⌘4 and the Kanban shortcut to ⌘5 so the main app surfaces continue the numeric shortcut sequence after Sidebar Tasks/Files/Diff.
  - Risk/Migration: The previous ⌘⇧K and ⌘⇧B shortcuts are no longer aliases.

### Fixed

- T254 — Made opened Assistant message tabs use the compact Pi markdown presentation so headings, lists, inline code, code blocks, and links match the nicer Pi panel style without changing normal Markdown previews.
  - Technical: applies the existing Pi markdown class only to `ai-message` preview tabs and keeps Markdown link button routing unchanged.
  - Risk/Migration: none.

- T255 — Fixed Cockpit and Kanban shortcuts so they match the editor toolbar controls and no longer reveal stale file or AI-message tabs when opening those surfaces.
  - Technical: Routes the Cockpit shortcut through the same Kanban-overlay-aware handler as the toolbar and makes the Kanban shortcut/button open-idempotent.
  - Risk/Migration: none.

- T256 — Fixed the Cockpit General tab icon so it uses a compass overview symbol that aligns visually with the neighboring cockpit task-tab icons.
  - Technical: Replaces the tiny `⌁` glyph with `🧭` and adds focused cockpit tab regression coverage.
  - Risk/Migration: none.

- T258 — Kept the Kanban board focused after Start task and Resume task run actions by no longer forcing the task detail rail open or retargeting an already-open rail.
  - Technical: Start/Resume success handlers now preserve existing detail state while leaving Pi session selection in the Kanban dispatcher thunks unchanged.
  - Risk/Migration: none.

- T273 — Fixed Cockpit toolbar navigation so Cockpit opens correctly after the operator opens Kanban, opens an Assistant message tab, then clicks Cockpit.
  - Technical: clears the local Kanban surface anchor on explicit Cockpit actions before activating the live Cockpit tab.
  - Risk/Migration: none.

- T278 — Restored normal macOS window dragging with an invisible top drag zone in the RepoHub GUI window.
  - Technical: adds a shared app-shell Tauri drag region, grants the Tauri window start-dragging permission, keeps the hit target transparent, and avoids custom cursor changes so the behavior applies in dev and production builds without changing panel resize or layout behavior.
  - Risk/Migration: none.

- T280 — Preserved guided Create task draft summaries in Pi activity messages that also include the confirmation questionnaire, so operators can review the draft while still using the Confirm/comment controls.
  - Technical: keeps raw `repohub-questionnaire` protocol JSON hidden and renders only the protocol block as the existing questionnaire widget.
  - Risk/Migration: none.

- T284 / PR #149 — Fixed PR smoke screenshot asset guidance so future screenshot evidence uses durable authenticated GitHub file links instead of private raw feature-branch URLs that break after merge cleanup.
  - Technical: `scripts/pr_smoke_assets.sh` now prints `github.com/.../blob/main/.github/pr-assets/...` Markdown plus a source-branch preview link, and the PR/Kanban helper guidance documents that public raw inline rendering is not required.
  - Risk/Migration: none.

## 0.1.2 — 2026-06-16

### Added

- T226 — Added optional quick-task templates to the Create task flow so operators can keep creating any generic ticket or launch Pi clarification for friction scans, test-coverage work, or bounded refactor candidates.
  - Technical: keeps canonical task creation inside Pi while preserving the generic guided prompt path, passing category-specific prompt guidance only for selected quick templates, requiring explicit target selection, and adding a bounded recent-session lookback for friction scans.
  - Risk/Migration: none.

- T228 — Added RepoHub GUI task worktree and PR helper scripts so agents use canonical absolute worktree paths and the local GitHub CLI-compatible create-then-view PR flow.
  - Technical: `scripts/task_worktree.sh` creates/verifies `repos/_worktrees/repohub-gui/<branch>` from `origin/main`; `scripts/task_pr.sh` avoids unsupported `gh pr create --json` and queries PR metadata with `gh pr view --json`.
  - Risk/Migration: none.

- T242 — Added a Start task confirmation dialog for Kanban runs so operators can optionally require QA manual smoke or Review/PR human approval gates while leaving autonomous end-to-end execution as the default.
  - Technical: Selected gates are written to `kanban.json` and injected into the initial Pi prompt so dispatcher runs stop truthfully at requested HITL gates.
  - Risk/Migration: none.

- T251 — Added safe RepoHub GUI worktree leftover cleanup commands so agents can list and explicitly remove stale no-`.git` directories under `repos/_worktrees/repohub-gui/` without touching active worktrees.
  - Technical: extends `scripts/task_worktree.sh` with `--list-leftovers` and `--delete-leftovers`; cleanup preserves registered `git worktree list` entries and any child containing `.git`.
  - Risk/Migration: none.

### Changed

- T253 — Cut RepoHub GUI `0.1.2` with synchronized app/package/Tauri/Cargo metadata and promoted release notes.
  - Technical: promotes the pending task fragments into the published changelog, clears consumed fragment files, and validates version consistency before publishing.
  - Risk/Migration: none.

- T230 — Reordered the editor toolbar into clearer action groups with thin dividers so refresh, task creation, Kanban/Cockpit, dictation, app settings/About, and memory status read left-to-right more naturally.
  - Technical: keeps existing button actions, titles, shortcuts, and memory indicator behavior while changing only toolbar rendering/styles and focused coverage.
  - Risk/Migration: none.

- T231 — Made Kanban cards more compact by removing the redundant visible Lane field while keeping lane columns, filters, details, and metadata intact.
  - Technical: moves the task status badge into the card title context and drops the card-level Lane/Task status grid.
  - Risk/Migration: none.

- T234 — Simplified Kanban task details by removing the low-signal advanced policy/debug metadata section while keeping Start task, Resume task run, and terminalization signals visible.
  - Technical: scheduler writeback now omits generic one-click policy boilerplate unless task-specific exceptions exist, preserves historical parser compatibility, and relies on the Pi session plus terminal verifier instead of hidden manual outcome controls.
  - Risk/Migration: existing `kanban.json` policy fields continue to parse; new scheduler writes are less noisy.

- T235 — Simplified the Kanban editor title bar so the board presents as `Kanban board` without the stale `projection-only` suffix.
  - Technical: also changes the no-`kanban.json` policy fallback label to `No kanban.json mode recorded` so debug details no longer imply the board is read-only.
  - Risk/Migration: none.

- T238 — Simplified the Kanban transition dialog by removing the Substate, Next action, Resume prompt, and Evidence inputs, leaving target lane, transition reason, and required return-pushback fields.
  - Technical: transition writeback now derives parser-compatible Substate values internally and preserves existing Handoff metadata, falling back to safe defaults only when older metadata is missing.
  - Risk/Migration: historical `kanban.json` Substate and Handoff fields remain parser-compatible; no migration required.

- T245 — Added a `⌘⇧T` Create task shortcut and moved the Kanban Filters toggle into the Editor toolbar so the Kanban board controls live with the rest of the surface actions.
  - Technical: keeps existing Kanban filter persistence and panel behavior while removing the old board-internal Filters toolbar row.
  - Risk/Migration: none.

- T248 — Updated the cockpit “Skills & commands read” widget to show exact read-size metadata for detected skill and slash-command docs.
  - Technical: derives line/character/byte metadata from actual successful read tool results before read content is omitted from activity history.
  - Risk/Migration: none.

### Fixed

- T227 — Made task-smoke screenshot capture available from normal production RepoHub GUI by exposing a narrow app-owned capture endpoint by default, so visual Pi RPC/Kanban tasks no longer depend on launching a second smoke-bridge instance.
  - Technical: `scripts/capture_app_window.sh` now talks to the production capture endpoint directly, reports hard diagnostics when the endpoint is unavailable, and rejects non-PNG/wrong-owner capture results instead of falling back to terminal-owned screenshot capture.
  - Risk/Migration: production still requires Screen Recording permission for the stable signed RepoHub GUI app; full production UI-driving bridge commands remain opt-in. `launch-prod.sh` now starts the binary inside the stable `.app` directly so normal task flow inherits the capture endpoint environment.
  - Docs/scripts: replaced machine-specific workspace examples/defaults with placeholder/env-var-based paths and harness-root inference so setup and smoke commands are portable across operator machines.

- T229 — Restored Pi RPC CLI activity-feed autoscroll so long assistant output follows the newest lines by default while preserving deliberate manual scrollback.
  - Technical: adds a bottom sentinel plus mutation/resize follow scheduling and narrows feed-level pointer scroll detection so interactive transcript controls are not mistaken for scrollbar drags.
  - Risk/Migration: none.

- T232 — Fixed guided Create task Pi sessions so the newly opened Create task tab becomes the active Pi tab even when another Pi session was already selected.
  - Technical: adds a narrow guided-session focus bridge in the Pi session panel and regression coverage that non-guided/Kanban registrations do not steal focus.
  - Risk/Migration: none.

- T233 — Fixed Pi RPC context-overflow recovery so the GUI follows pi auto-compaction instead of leaving the session in a terminal error state.
  - Technical: maps pi `compaction_start`/`compaction_end` events, detects `context_length_exceeded` provider errors, shows the CLI-equivalent overflow compaction status, and suppresses transient overflow errors while recovery is active.
  - Risk/Migration: none.

- T236 — Kept the About dialog's bottom Close action visible while the dialog content scrolls.
  - Technical: The existing About action row is now sticky inside the About modal scroll container, preserving Copy diagnostics, links, backdrop close, and dialog content.
  - Risk/Migration: none.

- T249 / PR #115 — Fixed Kanban Start task so the newly opened Pi session tab is selected immediately, matching the guided Create task flow.
  - Technical: Keeps generic external Pi registrations and Kanban Resume sessions from stealing the operator-selected tab.
  - Risk/Migration: none.

- T250 / PR #116 — Improved Kanban detail PR links so recorded GitHub PR URLs are readable and clearly styled in the task detail rail.
  - Technical: uses scoped PR row/link classes without changing PR, CI, or review-state metadata semantics.
  - Risk/Migration: none.

### Removed

- T239 — Removed the Kanban board search bar so the board relies on the existing Filters panel for narrowing cards.
  - Technical: Deletes the board-only search state, matching helper, filter pipeline term, empty-state search copy, and search input CSS while preserving sidebar file search and markdown preview search.
  - Risk/Migration: none.

- T241 — Removed the cockpit Review workflow so the cockpit focuses on General, Checklist, Trace, Plan, and read-only Diff inspection.
  - Technical: Deletes the Review tab/panel, inline comment composer, submit-review formatter/thunk, review session state, review CSS, and review-only tests while keeping Diff timeline/edit-window/follow-latest behavior.
  - Risk/Migration: none.

## 0.1.1 — 2026-06-15

### Added

- T204 — Added a format-preserving Kanban one-session transition helper and prompt phase ladder so autonomous task runs can move cards through Coding, QA, Review/PR, and terminal gate substates without ad-hoc `kanban.json` edits.
  - Technical: adds `scripts/kanban_session_transition.py` phase presets plus scheduler prompt guidance; terminal-state verification remains read-only.
  - Risk/Migration: none.
- T201 — Added explicit RepoHub GUI versioning guardrails and release-note release-cut guidance so app/package/Tauri/Cargo versions stay aligned with versioned release notes.
  - Technical: `package.json` is the version source of truth, `npm run version:check` verifies mirrored Tauri/Cargo metadata, and the Rust About metadata reads the package version injected by `build.rs`.
  - Risk/Migration: release cuts now update package, Tauri, and Cargo versions together before moving `Unreleased` notes into a dated version heading.
- T199 — Added a `scripts/prepare_worktree.sh` bootstrap/preflight helper so task-scoped worktrees install missing local npm dependencies, check Rust readiness, and print the standard isolated dev-smoke sequence before validation.
  - Technical: default mode mutates only the current checkout's ignored `node_modules`; `--check` provides a non-mutating preflight for agents that need to detect missing setup.
  - Risk/Migration: none.
- T196 — Added a richer About dialog with version/build, workspace/runtime diagnostics, support links, and a copyable diagnostic summary.
  - Technical: replaces the native macOS About menu item with an in-app dialog backed by a low-risk Tauri metadata command and service-wrapped menu event.
  - Risk/Migration: none.
- T191 — Added a bounded `scripts/dev_bridge.sh wait-health` helper and smoke guidance so isolated dev-app smoke scripts wait for the bridge port printed by `launch-dev.sh` before issuing UI commands.
  - Technical: `wait-health` requires both `/health` and a safe `get-state` command roundtrip; `smoke_pi_bridge.sh` now uses it and docs standardize per-instance `REPOHUB_DEV_*` port examples.
  - Risk/Migration: none.
- T189 / PR #41 — Linked E0007 policy/orientation docs to the repo-local release-note workflow so future repo-changing tasks check `RELEASE_NOTES.md` before close.
- T185 — Added this release-note process pilot so RepoHub GUI changes have a standard close-time place to record operator-facing changes, technical notes, and migration/risk notes when needed.
- T221 — Added a guided Create task entry point that captures a rough idea, selects an existing or new-epic target, and launches a dedicated Pi clarification session before any task ticket is created.
  - Technical: adds a prompt builder/session thunk plus focused modal UI and tests; the prompt reads canonical RepoHub task docs, performs duplicate checks, prefers the questionnaire add-on when available, and falls back to RPC-supported input/select/confirm questions.
  - Risk/Migration: none.

### Changed

- T223 — Formalized the RepoHub GUI release-cut procedure and cut version `0.1.1` with synchronized app/package/Tauri/Cargo metadata and versioned release notes.
  - Technical: release cuts now follow a documented operator-gated runbook for fragment review, version updates, release-note promotion, validation, build/smoke evidence, PR/CI, merge, and publish/tag/distribution handoff.
  - Risk/Migration: git tags, GitHub releases, notarization, distribution, and announcements remain explicit operator approval gates.
- T203 — Documented the smoke evidence contract so GUI task records include a saved `tmp/screenshots/` artifact for visual changes, or an explicit skip/failure reason with bridge/DOM/operator evidence when screenshots are not useful or cannot be captured.
  - Technical: updates bridge/overview/README guidance and makes `smoke_pi_bridge.sh` default screenshots land in repo-local `tmp/screenshots/` with timestamped names.
  - Risk/Migration: none.
- T200 — Documented canonical Vitest commands for full, focused, coverage, watch, and serial-debug runs so agents avoid Jest-only flags during validation.
  - Technical: adds a docs guard test that allows explicit warnings but fails runnable docs/scripts if unsupported Jest flags are reintroduced.
  - Risk/Migration: none.
- T197 — Added structured task ↔ PR linkage for Kanban runs so task details expose PR URL/number/state/CI/task backlink and one-session PR prompts include a RepoHub task backlink section.
  - Technical: `kanban.json` now supports `PR number`, `PR URL`, `PR state`, `PR CI`, and `PR task link` fields with checklist PR fallback parsing for older tasks.
  - Risk/Migration: existing free-form `PR` metadata remains supported.
- T186 — Added production app identity diagnostics and narrowed Screen Recording guidance so agents verify stable path/signature/fallback state before asking operators to re-enable an already-allowed RepoHub GUI app.
  - Technical: `scripts/prod_app_identity.sh` reports bundle id, TeamIdentifier, signing summary, and running process paths; install/launch/smoke helpers now print diagnostics and distinguish terminal-owned screenshot failures from production Pi RPC screenshot failures.
  - Risk/Migration: none.
- T193 / PR #46 — Reduced low-signal Kanban autonomy-policy noise in task details and Kanban-started Pi prompts while keeping explicit safety gates visible.
  - Technical: detail rail now emphasizes compact safety gates and task-specific policy exceptions; prompt construction no longer copies the full allowed/forbidden/stop-condition lists verbatim.
  - Risk/Migration: none.
- T208 / PR #62 — Changed release-note capture so feature branches add per-task fragments under `release-notes/unreleased/` instead of editing the shared `RELEASE_NOTES.md` `Unreleased` block.
  - Technical: adds fragment format/validation guidance plus `scripts/collect_release_note_fragments.py` for release-cut preview and checks.
  - Risk/Migration: release-cut tasks now validate/copy/delete consumed fragments when promoting notes into a dated release section.
- T209 — Dev builds no longer run native Pi/harness git sync by default, preventing local dev app instances from auto-committing harness/control changes normally handled by production.
  - Technical: set `VITE_REPOHUB_DEV_NATIVE_GIT_SYNC=1` when intentionally testing native Pi lifecycle git sync in dev; production builds remain enabled by default.
  - Risk/Migration: manual git status/diff and manual commit/push actions are unchanged.
- T210 — Refined the Cockpit General tab into a true four-quadrant session overview, with failed tool calls using the same expandable card behavior as normal tool calls.
  - Technical: Failed tool summaries now retain enough input metadata for expandable details, and the General tab layout uses an explicit 2×2 grid: latest AI and failed tools on the left, skills/commands and tool calls on the right.
  - Risk/Migration: none.
- T211 — Moved the About button to the end of the editor toolbar so it sits next to the memory indicator.
  - Technical: preserves the existing About dialog behavior while changing only the toolbar action order.
  - Risk/Migration: none.
- T212 — Updated Kanban cards to show each task's epic number and removed the unreliable PR-ready card badge from the board.
  - Technical: derives the card tag from each card's epic metadata and keeps PR state available in detail/metadata surfaces without showing a card-level PR-ready signal.
  - Risk/Migration: none.
- T214 / PR #71 — Added production app identity diagnostics that distinguish stable signed app identity from target-bundle/raw-binary fallback when investigating Screen Recording/TCC failures.
- T216 — Improved the Kanban task detail rail so the header and Close button stay reachable while the detail content scrolls, with Task files moved near the top for faster checklist/plan/trace access.
  - Technical: Detail content now scrolls inside a dedicated container below the fixed rail header.
  - Risk/Migration: none.
- T218 — Documented separate onboarding profiles for normal operators versus RepoHub GUI contributors.
  - Technical: Normal operators can use a prebuilt installed app with `km-repo-tasks` and do not need the GUI source clone, Rust/Cargo, Tauri, or GUI `npm ci`; source-build instructions remain available for GUI maintainers.
  - Risk/Migration: Existing checkouts keep working; new machines should choose the lightweight operator path unless they need to modify or rebuild RepoHub GUI.
- T220 — Simplified the Kanban task-start prompt so one-session runs rely on canonical RepoHub harness behavior, while keeping Kanban-specific task/run metadata, PR backlinking, transition-helper guidance, and terminal-verifier routing.
  - Technical: Removes duplicated inline E0007-only workflow wording and points terminalization through the workspace Kanban terminal verifier.
  - Risk/Migration: none.
- T222 — Simplified the Create task intake dialog and added a Pi session questionnaire widget so structured clarification questions can be answered in the GUI when the questionnaire tool appears in Pi RPC activity.
  - Technical: removes the redundant start-confirmation checkbox and visible pre-session contract block, closes the modal after successful Pi session start, parses questionnaire-style payloads, renders RepoHub-owned questionnaire protocol messages without calling the native Pi questionnaire tool, lets questionnaire entries open in a larger answer dialog, sends collected answers back to Pi as a normal message, keeps fallback UI focused on the questions instead of showing native tool errors, and trims guided prompt context so it references workspace counts/selected epic files instead of embedding the full epic/task list.
  - Risk/Migration: none.
- T224 — Added an About dialog Shortcuts section for app-level shortcuts and removed the redundant Recent files / Recent AI messages shortcut-only toolbar buttons while keeping the keyboard shortcuts available.
  - Risk/Migration: none.
- T225 — Removed the Plan and Analysis columns from the Kanban board so created tickets enter Intake until activated, then move directly into Coding or later delivery lanes.
  - Technical: maps legacy `kanban.json` Plan/Analysis lane metadata into supported lanes and updates transition/scheduler/autonomy copy and tests.
  - Risk/Migration: existing task metadata is preserved; legacy Plan/Analysis cards are shown in Intake for not-started tasks or Coding for active tasks.

### Fixed

- T207 — Fixed Kanban cockpit/resume regressions so the header Cockpit button opens the cockpit in one click from the Kanban board and the Resume task run action sends a literal `resume` command to the restored Pi session.
  - Technical: treats Cockpit clicks from the Kanban overlay as explicit show/activate gestures and prefixes preserved-session resume input with `resume` plus dispatcher context.
  - Risk/Migration: none.
- T206 — Reverted the Pi RPC CLI edit/write activity rendering changes from T194/T205 to restore the pre-PR #49 lazy/collapsed behavior after the rich diff rendering continued to throttle the app.
  - Technical: removes automatic rich diff mounting for active/latest edit/write entries and restores the previous lightweight streaming card behavior.
  - Risk/Migration: operators lose the T194 edit-diff streaming polish, intentionally, in favor of responsiveness.
- T202 — Restored clickable Markdown links in Pi RPC assistant previews, including cockpit/latest-message surfaces with no selected task.
  - Technical: centralizes safe link target resolution for `http(s)`, `file://`, workspace-relative, hash-only, and unsupported protocols across Pi panel, cockpit previews, and AI message tabs.
  - Risk/Migration: none.
- T190 / PR #43 — Fixed Kanban-started cockpit status context so the cockpit header keeps showing the task the Pi session was started for instead of being retargeted by later heuristic activity from another task.
  - Technical: stores explicit Kanban Pi RPC session context at registration time and gives it precedence over fallback remembered task paths.
  - Risk/Migration: none.
- T188 / PR #40 — Restored the recent AI messages picker so thinking-only sessions stay hidden by default until the operator toggles thinking on.
  - Technical: preserves the cockpit latest-message thinking fallback while making the picker’s assistant-only filter authoritative again.
  - Risk/Migration: none.
- T213 — Fixed raw GitHub PR URLs in Pi RPC assistant output so completion summaries such as `PR merged: https://github.com/.../pull/64` render as clickable safe-link controls.
  - Technical: extends the Pi activity markdown renderer to autolink raw `http(s)` URLs while preserving Markdown links, code-block safety, and the existing safe opener path.
  - Risk/Migration: none.
- T217 — Added a single production app-owned screenshot helper for smoke tests so stable RepoHub GUI captures dev-build windows without requiring Screen Recording permission for each generated dev app identity.

### Removed

- T215 — Removed the Kanban detail rail’s guardrail-entry section, empty state, and “Add guardrail result” dialog so the board no longer exposes premature manual guardrail capture UI.
  - Technical: keeps parsed guardrail metadata available for card overlays, autonomy gates, and scheduler decisions while deleting the unused capture modal/wiring.
  - Risk/Migration: none.

## Entry format

Use the most specific heading that applies (`Added`, `Changed`, `Fixed`, `Removed`, `Security`, or `Internal`). Keep each bullet concise and operator-facing first:

```markdown
- T123 / PR #45 — Operator-facing summary.
  - Technical: implementation detail useful to maintainers, if relevant.
  - Risk/Migration: required operator action, compatibility concern, or rollback note, if relevant.
```

## When a task needs an entry

Add a release-note fragment for changes that affect operators, users, install/build behavior, app workflow, task lifecycle behavior, persistence, integration contracts, public docs, or repo operation. Use `release-notes/unreleased/TNNN-short-slug.md`; release-cut work promotes reviewed fragments into this file.

A task can record “no release note needed” in its checklist/trace instead of editing this file when the change is only tests, refactoring with no behavior change, chores with no repo-operation impact, or an abandoned/experimental change that does not ship.

Multi-repo tasks update each affected repo’s release notes independently. If only one repo has a shippable/operator-facing change, only that repo needs an entry.
