# Claude Code subscription integration

Pivan bundles the [Pi maintainers' extension](https://github.com/earendil-works/pi-claude-code), pinned to commit `d5b5e04c314d3452d357174d16d10dda34daa2d2` (package `@earendil-works/pi-claude-code` 0.1.0, MIT). It is **Off by default**. No runtime package installation or arbitrary extension discovery is enabled. The [bundled Pi runtime](integration-event-sources.md#pi-rpc-conformance-matrix-current-bundle) hosts the extension. The bundle applies checked source-owned build-time corrections against that exact pin: cloned historical CLI system messages omit rejected per-message `output_config`; interrupted replay supplies error results for unanswered tool calls and skips aborted or errored assistant turns; existing stream events preserve upstream SSE chunk timing/provenance without tagging CLI/final replay; and a Claude Code child killed by a signal is reported as `Claude Code process terminated by signal <SIG>`, wording Pi's built-in auto-retry recognizes, so the turn is retried instead of ending until you send another prompt (a user abort and non-zero exit codes are still not retried). Top-level request settings, saved carriers, auth and transport routing remain unchanged. Preparation verifies exact upstream inputs and corrected output digests; packaged inventory verifies the corrected bytes. There is no installed-runtime patch or dependency upgrade.

## Enable and apply

In **App Settings → Claude Code**, enable the integration after installing the official Claude Code CLI separately. Pivan makes one passive executable-presence observation per native app startup, without executing the CLI, evaluating shell profiles or checking login. Missing/unknown presence prevents enabling; **Recheck** is available only while unavailable. Opening Settings, saving the toggle and launching a session do not repeat that observation. A positive observation is cached for this app run, not proof the executable still exists, is trusted, is authenticated or has subscription access.

The native `claude_code_subscription` adapter owns presence observation and
app-wide enable storage in Pivan's app-support `claude-code-subscription.json`.
The choice persists across workspace changes and native restarts. Confirmed saves
are revision-checked and atomic. Read/save errors are visible, not successful Off
defaults. Saved On remains visible and can be turned Off when the CLI is missing.
Malformed/inaccessible storage must be repaired before it can be saved.

Only **future Pi processes**, including newly launched Resume, load the pinned
extension while enabled. Startup preserves `--no-extensions`, the guard, catalog,
skills and task admission. The setting does not itself launch sessions, change
model/thinking preferences, stop turns or unload the provider from live processes.

Sign in separately with `claude auth login`; inspect status with `claude auth status`. Installed but signed-out permits enabling, but not authenticated model availability. The provider appears through existing model pickers only when Pi verifies availability. Login/logout remain CLI-owned; Pivan's auth display directs you to the CLI instead of copying credentials. `PI_CLAUDE_CODE_COMMAND` may name the executable, including an explicit path with spaces; passive presence uses inherited PATH plus known installation locations, without shell evaluation. Actual upstream auth/request resolution remains independent.

Unavailable Claude Code defaults and saved Resume models produce explicit errors rather than allowing a Pivan-selected fallback to an API-billed provider. Choose another model deliberately when needed.

## Model choices

Shared pickers visibly identify **Claude Code** under Subscription,
retain technical `provider/model` IDs, and distinguish direct Anthropic OAuth and
unknown credentials without inferring API-key use or billing guarantees. Pre-launch
controls prepare choices while the dialog is open; general choices need not wait
for a slow/unavailable Claude Code catalog. Warm results are presentation-only, not
authentication or launch authorization. Explicit unavailable selections remain visible
and retained for launch verification. [Preparation lifetime](session-interaction.md#model-choices-and-authentication-presentation-t1727)
owns reuse, cancellation and freshness limits. The full warning below is unchanged.

The pin's fallback catalog can map an older model ID to a moving CLI alias, which
also affects recorded price metadata and model-specific replay capabilities.
The replay correction is not a catalog/alias routing fix, and Pi's selected label
alone is not actual-service model proof.

## Privacy, quota and limitations

While enabled, upstream discovery may contact Claude Code's feature-flag/catalog
services and send telemetry, not conversation or generation requests. The bounded
native catalog helper uses Pi's exact loader and `ModelRuntime` for the pinned
resource, never user/workspace extension lists. It refreshes **only this provider**,
keeps unrelated metadata/auth non-refreshing and honors `PI_OFFLINE`. A failed
discovery reports a diagnostic without removing unrelated choices. Auth metadata
uses the same resource without model-network refresh. Settings reads, Recheck and
toggle do not trigger discovery or authentication.

Upstream preserves inherited `DISABLE_TELEMETRY`, `CLAUDE_CODE_DISABLE_NONESSENTIAL_TRAFFIC`, `DO_NOT_TRACK` and `DISABLE_GROWTHBOOK`. Nonempty values for the first two include `0` and `false`; opt-outs can reduce the catalog and are never cleared to restore models. Conversation workers disable nonessential traffic/telemetry. Updates, marketplace installation, feedback uploads and error reporting remain disabled upstream.

Usage consumes the CLI account's quota/rate limits, not unlimited or separate access. Upstream rejects usage credits by default. Only the explicit environment opt-in `PI_CLAUDE_CODE_ALLOW_USAGE_CREDITS` permits them; Pivan never sets it or adds a paid-credit control. A rejection after a response **cannot guarantee no charge already occurred**. Provider refusal and billing rules remain authoritative.

Pi continues to own conversation history, tools, approvals and compaction. The upstream loopback-only relay and inert tool inventory do not give Claude Code a second tool executor. Authentication/backend-conflict refusals, child-only API-key stripping and cancellation remain upstream-owned. No credential files are copied, migrated or logged. This model-transport relay is not the removed Claude GUI/HTTP event-ingestion bridge.

Branches, earlier-message edits and setting/tool changes may require full-history replay, adding latency/quota. Complex tool schemas may be simplified. Disabling affects only subsequent processes, not existing workers/relay resources. Upstream/Pi own shutdown and cancellation. This integration is not Anthropic endorsement or a guarantee of present or future access, billing or availability.

## Output and Model stream measurements

Claude Code Indicators Output is the **aggregate approximate upstream-stream rate**
for measurable non-thinking text plus raw tool-call arguments, not just the latest
call: sum of matching estimated tokens divided by sum of matching source seconds.
The pinned producer stamps each upstream SSE chunk before parsing/translation;
all its frames share that receipt. Native pipe buffering cannot compress that source
interval, and CLI/final replay is never tagged as upstream streaming. Thinking,
initial wait, tool execution and unmeasurable first/single-receipt populations are
excluded. Ordinary BPE refinement does not erase previously measured streams.

Missing/legacy identity or source facts, replay and unmeasurable intervals remain
**`—`**, never fake zero or an unqualified native-delivery fallback. Source SSE is
an observation, not exact remote compute timing or exact model tokens; remote-service
buffering is still possible. No rate ceiling or guessed buffering threshold is used.
Other providers retain their existing approximate native-delivery semantics.

Model stream retains actual frontend-observed non-thinking coverage, independent of
Output availability. A replayed burst can legitimately be shorter than the existing
two-second legend threshold; no slice or generation interval is fabricated. Thinking
and confirmed execution retain their own attribution. See [measurement bases and
limits](response-measurements.md#numbers-only-session-statistics-t1223).

## Warning

The following historical warning is preserved at the operator's request; it is not an independently verified current billing-policy claim.

> The future of this extension is uncertain. Right now it works by running Pi's requests through the official Claude Code CLI in non-interactive mode (claude -p), and that usage counts against your normal Claude subscription limits. In May 2026 Anthropic [announced](https://support.claude.com/en/articles/15036540-use-the-claude-agent-sdk-with-your-claude-plan) that claude -p, Agent SDK, and third-party usage would move to a separate, smaller "Agent SDK credit" billed at API rates. Anthropic has since put that change on hold and says it will give advance notice before any future change.
>
> Until then the extension keeps working as described here, but that could change at any time. If Anthropic changes how claude -p usage is billed, this extension may cost more, stop drawing from your subscription, or stop working altogether. See Zed's [write-up](https://zed.dev/blog/anthropic-subscription-changes) for more background.

## Maintainer validation

Build preparation consumes the nested committed lock and checks the complete runtime-module/license digest inventory in `src-tauri/bundled-pi-cli/claude-code-resource.json`, including warm/alias paths. Artifact verification checks that same packaged inventory. The upstream source pin is unchanged; the checked replay and source-timing corrections described above are included in the final inventory. Remove the interrupted-replay correction when the pinned upstream contains an equivalent fix, and the signal-exit wording correction when upstream words a signal exit so that Pi's classifier treats it as retryable (or retries it itself); revalidate the input and final inventory hashes when changing the pin.

`node scripts/smoke-claude-code-subscription.mjs <fresh-task-scratch-child>` exercises the actual bundled extension and exact Pi RPC host with isolated synthetic CLI/auth/catalog/tool/abort/signal-exit auto-retry/recovery/Resume inputs, including a persisted unanswered tool call. It makes no real provider requests and is not subscription, billing, installed-app or real-service proof. Upstream's exact-pin relay/privacy/billing tests and affected native/UI suites complement it. Actual app smoke uses the [disposable identity-bound recipe](dev-bridge.md#disposable-development-smoke-recommended-for-task-fixtures), without provider workers. Real-service proof requires legitimately available existing CLI authentication; never install, log in, copy credentials or opt into paid credits automatically.
