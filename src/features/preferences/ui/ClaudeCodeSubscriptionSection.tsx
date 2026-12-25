import { useEffect } from "react";
import "./ClaudeCodeSubscriptionSection.css";
import { useAppDispatch, useAppSelector } from "../../../store/hooks";
import { selectClaudeCodeSubscription } from "../../../store/selectors/uiPrefsSelectors";
import { applyClaudeCodeSubscription } from "../../../store/thunks/claudeCodeSubscriptionThunks";

export function ClaudeCodeSubscriptionSection() {
  const dispatch = useAppDispatch();
  const { value, applying, operation, error } = useAppSelector(selectClaudeCodeSubscription);
  useEffect(() => {
    void dispatch(applyClaudeCodeSubscription({ kind: "read" }));
  }, [dispatch]);
  const unavailable = value?.presence !== "present";
  return (
    <section
      className="app-settings-section app-settings-section-card claude-code-settings"
      aria-labelledby="claude-code-title"
    >
      <h3 id="claude-code-title" className="app-settings-section-title">
        Claude Code
      </h3>
      <label className="app-setting-row">
        <span className="app-setting-copy">
          <span className="app-setting-label">Enable Claude Code subscription</span>
          <span id="claude-code-scope" className="app-setting-description">
            App-wide. Applies to future Pi processes, including newly launched Resume. Existing
            sessions keep their loaded providers. This does not select a model or sign you in.
          </span>
        </span>
        <input
          type="checkbox"
          aria-label="Enable Claude Code subscription"
          aria-describedby="claude-code-scope claude-code-prerequisite"
          checked={value?.enabled === true}
          disabled={!value || applying || (!value.enabled && unavailable)}
          onChange={(event) =>
            void dispatch(
              applyClaudeCodeSubscription({ kind: "save", enabled: event.target.checked }),
            )
          }
        />
      </label>
      <label className="app-setting-row">
        <span className="app-setting-copy">
          <span className="app-setting-label">Enable web search</span>
          <span id="claude-code-web-search-scope" className="app-setting-description">
            Adds a web search tool to newly started AI sessions of any model. Each search runs
            Claude Sonnet and counts against your Claude plan limits.
          </span>
        </span>
        <input
          type="checkbox"
          aria-label="Enable web search"
          aria-describedby="claude-code-web-search-scope claude-code-prerequisite"
          checked={value?.webSearch === true}
          disabled={!value || applying || (!value.webSearch && unavailable)}
          onChange={(event) =>
            void dispatch(
              applyClaudeCodeSubscription({ kind: "save", webSearch: event.target.checked }),
            )
          }
        />
      </label>
      <p id="claude-code-prerequisite" className="app-setting-description">
        {!value
          ? "Reading saved choice and startup CLI check…"
          : unavailable
            ? (value.reason ?? "Claude Code presence is unknown. Recheck before enabling.")
            : "Claude Code CLI found (cached this app run). Presence is not login or subscription access; sign in separately with claude auth login."}
      </p>
      {unavailable && (
        <button
          type="button"
          className="secondary-button compact-button"
          disabled={applying}
          onClick={() =>
            void dispatch(applyClaudeCodeSubscription({ kind: value ? "recheck" : "read" }))
          }
        >
          {applying ? "Checking…" : value ? "Recheck" : "Reload settings"}
        </button>
      )}
      {applying && operation === "save" && <p role="status">Saving Claude Code preference…</p>}
      {!applying && !error && operation === "save" && (
        <p role="status">Claude Code preference saved.</p>
      )}
      {error && (
        <p role="alert">
          {error}{" "}
          <button
            type="button"
            className="secondary-button compact-button"
            disabled={applying}
            onClick={() => void dispatch(applyClaudeCodeSubscription({ kind: "read" }))}
          >
            Reload settings
          </button>
        </p>
      )}
      <p className="app-setting-description">
        Pi routes subscription requests through the separately installed official Claude Code CLI,
        not the direct provider route. Install and sign in to the CLI separately. Upstream access
        and billing rules can change, and this integration may stop working; access is not
        unlimited. Enabled model discovery can contact Claude Code catalog/feature-flag services and
        send usage telemetry. Inherited privacy opt-outs are preserved. Pi owns conversations, tools
        and approvals.
      </p>
      <details>
        <summary>Warning and integration details</summary>
        <h4>Warning</h4>
        <p className="app-setting-description">
          The future of this extension is uncertain. Right now it works by running Pi's requests
          through the official Claude Code CLI in non-interactive mode (claude -p), and that usage
          counts against your normal Claude subscription limits. In May 2026 Anthropic{" "}
          <a
            href="https://support.claude.com/en/articles/15036540-use-the-claude-agent-sdk-with-your-claude-plan"
            target="_blank"
            rel="noreferrer"
          >
            announced
          </a>{" "}
          that claude -p, Agent SDK, and third-party usage would move to a separate, smaller "Agent
          SDK credit" billed at API rates. Anthropic has since put that change on hold and says it
          will give advance notice before any future change.
        </p>
        <p className="app-setting-description">
          Until then the extension keeps working as described here, but that could change at any
          time. If Anthropic changes how claude -p usage is billed, this extension may cost more,
          stop drawing from your subscription, or stop working altogether. See Zed's{" "}
          <a
            href="https://zed.dev/blog/anthropic-subscription-changes"
            target="_blank"
            rel="noreferrer"
          >
            write-up
          </a>{" "}
          for more background.
        </p>
        <p className="app-setting-description">
          This historical upstream warning is preserved as requested, not an independently verified
          current billing policy or Anthropic endorsement. The{" "}
          <a
            href="https://github.com/earendil-works/pi-claude-code"
            target="_blank"
            rel="noreferrer"
          >
            upstream extension
          </a>{" "}
          preserves DISABLE_TELEMETRY, CLAUDE_CODE_DISABLE_NONESSENTIAL_TRAFFIC, DO_NOT_TRACK and
          DISABLE_GROWTHBOOK. Nonempty values, including 0 or false for the first two, can reduce
          the catalog. Workers disable nonessential traffic. No conversation or generation request
          is sent by discovery.
        </p>
        <p className="app-setting-description">
          Usage credits are rejected by default. PI_CLAUDE_CODE_ALLOW_USAGE_CREDITS is an explicit
          environment opt-in, never set by Pivan. Rejection after a response cannot guarantee no
          charge occurred. Branching, replay and tool changes can use more quota; complex tool
          schemas may be simplified. Installation and login remain CLI-owned. No credentials are
          copied or stored by this toggle.
        </p>
      </details>
    </section>
  );
}
