import { useEffect, useId, useRef, useState } from "react";
import type { TemplateRepairEntry, TemplateRepairOutcome } from "../../../services/workspace";
import type { useWorkspaceTemplateRepair } from "../hooks/useWorkspaceTemplateRepair";
import { copyDiagnosticText } from "./copyDiagnosticText";

const button = "secondary-button compact-button";

function PatchResult({
  outcome,
}: {
  outcome: Extract<TemplateRepairOutcome, { effect: "patch" }>;
}) {
  const [copy, setCopy] = useState<"copied" | "failed" | null>(null);

  async function copyPatch() {
    setCopy(
      await copyDiagnosticText(
        () => outcome.patch,
        navigator.clipboard ? (value) => navigator.clipboard.writeText(value) : undefined,
      ),
    );
  }

  return (
    <>
      <p role="status">Patch prepared. No checkout was changed; workspace drift remains.</p>
      <p>Copy and save the patch for review against the commit shown below.</p>
      <PatchBase base={outcome.base} />
      <textarea
        aria-label="Scaffold patch"
        className="template-repair-patch"
        readOnly
        value={outcome.patch}
      />
      <div className="template-repair-actions">
        <button type="button" className={button} onClick={() => void copyPatch()}>
          Copy patch
        </button>
        {copy === "copied" && <span role="status">Copied</span>}
        {copy === "failed" && (
          <span role="alert">Could not copy. Select and copy the patch text.</span>
        )}
      </div>
    </>
  );
}

function PatchBase({ base }: { base: NonNullable<TemplateRepairEntry["patchBase"]> }) {
  return (
    <dl className="template-repair-base">
      <dt>Checkout</dt>
      <dd>{base.checkout}</dd>
      <dt>Origin</dt>
      <dd>{base.origin}</dd>
      <dt>Base commit</dt>
      <dd>
        <code>{base.commit}</code>
      </dd>
      <dt>Scaffold file</dt>
      <dd>
        <code>{base.path}</code>
      </dd>
    </dl>
  );
}

export function WorkspaceTemplateRepairPanel({
  repair,
  onClose,
  onReview,
}: {
  repair: ReturnType<typeof useWorkspaceTemplateRepair>;
  onClose: () => void;
  onReview?: (workspaceRoot: string, observations: string) => boolean;
}) {
  const { state, choose, confirm } = repair;
  const titleId = useId();
  const reviewHintId = useId();
  const [failedReviewId, setFailedReviewId] = useState<string | null>(null);
  const heading = useRef<HTMLHeadingElement>(null);
  const stage = state.kind === "preview" && state.choice ? "choice" : state.kind;
  useEffect(() => {
    if (stage !== "idle") heading.current?.focus();
  }, [stage]);

  if (state.kind === "idle") return null;
  const choice = state.kind === "preview" ? state.choice : undefined;
  const closingLabel =
    state.kind === "outcome" || state.kind === "error" ? "Close repair" : "Cancel repair";

  return (
    <section className="template-repair-panel" aria-labelledby={titleId}>
      <h3 id={titleId} ref={heading} tabIndex={-1}>
        {choice ? "Confirm template repair" : "Template repair"}
      </h3>
      {state.kind === "loading" && <p role="status">Checking local file history…</p>}
      {state.kind === "confirming" && <p role="status">Completing the confirmed action…</p>}
      {state.kind === "error" && <p role="alert">{state.message}</p>}
      {state.kind === "preview" && (
        <p>
          <strong>Workspace:</strong> {state.preview.workspaceRoot}
        </p>
      )}
      {state.kind === "preview" && !choice && state.preview.entries.length > 0 && onReview && (
        <>
          <div className="template-repair-actions">
            <button
              type="button"
              className={button}
              aria-describedby={reviewHintId}
              onClick={() => {
                const { id, workspaceRoot, entries } = state.preview;
                const opened = onReview(workspaceRoot, JSON.stringify(entries));
                setFailedReviewId(opened ? null : id);
              }}
            >
              Ask AI to review
            </button>
            <span id={reviewHintId}>
              Opens a session with Git revision facts, not file contents.
            </span>
          </div>
          {failedReviewId === state.preview.id && (
            <p role="alert">
              Could not open the review session. You can still review a repair below.
            </p>
          )}
        </>
      )}
      {state.kind === "preview" &&
        !choice &&
        (state.preview.entries.length ? (
          <ul className="template-repair-files">
            {state.preview.entries.map((entry) => (
              <li key={entry.path}>
                <strong>
                  {entry.missing ? "Missing" : "Changed"}: <code>{entry.path}</code>
                </strong>
                {entry.patchUnavailable && <p>Patch unavailable: {entry.patchUnavailable}</p>}
                <div className="template-repair-actions">
                  <button
                    type="button"
                    className={button}
                    onClick={() => choose({ entry, effect: "restore" })}
                  >
                    Review restore: {entry.path}
                  </button>
                  {entry.patchBase && (
                    <button
                      type="button"
                      className={button}
                      onClick={() => choose({ entry, effect: "patch" })}
                    >
                      Review patch: {entry.path}
                    </button>
                  )}
                </div>
              </li>
            ))}
          </ul>
        ) : (
          <p>No repairable drift was found. Use Recheck to refresh the Template row.</p>
        ))}
      {choice && (
        <>
          {choice.effect === "restore" ? (
            <p>
              {choice.entry.missing ? "Create" : "Replace"} <code>{choice.entry.path}</code> using
              the running app template.
              {!choice.entry.missing && " The existing file will be kept as a backup."}
            </p>
          ) : (
            <>
              <p>
                Prepare a reviewable patch from <code>{choice.entry.path}</code>. Nothing will be
                applied.
              </p>
              {choice.entry.patchBase && <PatchBase base={choice.entry.patchBase} />}
            </>
          )}
          <div className="template-repair-actions">
            <button type="button" className={button} onClick={() => choose()}>
              Back
            </button>
            <button type="button" className={button} onClick={() => void confirm()}>
              {choice.effect === "restore" ? "Restore from app template" : "Prepare scaffold patch"}
            </button>
          </div>
        </>
      )}
      {state.kind === "outcome" &&
        (state.outcome.effect === "patch" ? (
          <PatchResult outcome={state.outcome} />
        ) : (
          <>
            {state.outcome.error ? (
              <p role="alert">
                {state.outcome.path}: {state.outcome.error}
              </p>
            ) : (
              <p role="status">
                Restored <code>{state.outcome.path}</code> from the running app template.
              </p>
            )}
            {state.outcome.backup && (
              <p>
                Original retained: <code>{state.outcome.backup}</code>
              </p>
            )}
          </>
        ))}
      {state.kind !== "confirming" && (
        <button type="button" className={button} onClick={onClose}>
          {closingLabel}
        </button>
      )}
    </section>
  );
}
