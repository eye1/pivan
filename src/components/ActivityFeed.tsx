/**
 * ActivityFeed — renders the Pi session activity log.
 * Extracted from PiHarnessPanel's inline IIFE (T098).
 * Handles tool-use/tool-result pairing, collapse logic,
 * streaming indicators, and special-case rendering for edit/write tools.
 */
import React from "react";
import type { PiRpcActivityEntry } from "../store/slices/piRpcSlice";
import { ActivityEntry, PiTextBody } from "./PiActivityEntry";
import type { PiMarkdownLinkHandler } from "./PiActivityEntry";
import { PiCodePreview, PiStaticDiffViewer } from "./PiStaticDiffViewer";
import { PiReadFileReference } from "./PiReadFileReference";
import { LazyActivityDetails } from "./LazyActivityDetails";
import { QuestionnaireToolWidget } from "./QuestionnaireToolWidget";
import {
  isConfirmationQuestionnaire,
  parseQuestionnairePayload,
  parseRepoHubQuestionnaireMessageParts,
  type QuestionnairePayload,
} from "../lib/questionnaire";
import {
  formatToolInput,
  formatToolResultMeta,
  getToolDisplayInfo,
  isReadEquivalentTool,
  truncateJson,
} from "../lib/pi";

interface ActivityFeedProps {
  activityLog: PiRpcActivityEntry[];
  isRunning: boolean;
  hideThinking?: boolean;
  onOpenMarkdownLink?: PiMarkdownLinkHandler;
  onSubmitQuestionnaireAnswers?: (message: string) => void;
  onHydrateCompactEntry?: (compactId: string) => void;
}

const COMPLETED_MARKDOWN_RENDER_WINDOW = 20;
const RECENT_VISIBLE_NON_USER_WINDOW = 60;

function questionnaireProtocolSummary(payload: QuestionnairePayload) {
  const isConfirmation = isConfirmationQuestionnaire(payload);
  return {
    label: isConfirmation ? "Confirmation" : "Questionnaire",
    meta: isConfirmation
      ? "confirm or comment"
      : `${payload.questions.length} question${payload.questions.length === 1 ? "" : "s"}`,
  };
}

function renderQuestionnaireProtocolDetails({
  key,
  payload,
  isRunning,
  onSubmitQuestionnaireAnswers,
}: {
  key: React.Key;
  payload: QuestionnairePayload;
  isRunning: boolean;
  onSubmitQuestionnaireAnswers?: (message: string) => void;
}) {
  const { label, meta } = questionnaireProtocolSummary(payload);
  return (
    <details key={key} open className="pi-entry-collapsible pi-tool-entry pi-tool-questionnaire">
      <summary className="pi-entry-summary pi-tool-summary">
        <span className="pi-tool-icon">❔</span>
        <strong>{label}</strong>
        <span className="pi-tool-meta">{meta}</span>
      </summary>
      <div className="pi-entry-body pi-tool-body">
        <QuestionnaireToolWidget
          input={payload}
          disabled={isRunning}
          showHeader={false}
          onSubmitAnswers={onSubmitQuestionnaireAnswers}
        />
      </div>
    </details>
  );
}

export function ActivityFeed({
  activityLog,
  isRunning,
  hideThinking,
  onOpenMarkdownLink,
  onSubmitQuestionnaireAnswers,
  onHydrateCompactEntry,
}: ActivityFeedProps) {
  if (activityLog.length === 0) return null;

  const rendered: React.ReactNode[] = [];
  const skip = new Set<number>();

  let latestUserInputIdx = -1;
  for (let i = activityLog.length - 1; i >= 0; i--) {
    if (activityLog[i].type === "user-input") {
      latestUserInputIdx = i;
      break;
    }
  }
  const currentTurnStartIdx = latestUserInputIdx === -1 ? 0 : latestUserInputIdx;

  const visibleNonUserIndexes: number[] = [];
  const preScanSkip = new Set<number>();
  for (let i = 0; i < activityLog.length; i++) {
    if (preScanSkip.has(i)) continue;
    const entry = activityLog[i];
    if (entry.type === "thinking" && hideThinking) continue;
    if (entry.type === "tool-use" && "id" in entry) {
      const resultIdx = activityLog.findIndex(
        (e, j) =>
          j > i && e.type === "tool-result" && e.toolUseId === entry.id && !preScanSkip.has(j),
      );
      if (resultIdx !== -1) {
        preScanSkip.add(resultIdx);
      }
    }
    if (entry.type !== "user-input") {
      visibleNonUserIndexes.push(i);
    }
  }
  const recentVisibleNonUserIndexes = new Set(
    visibleNonUserIndexes.slice(-RECENT_VISIBLE_NON_USER_WINDOW),
  );
  const markdownIndexes: number[] = [];
  for (let i = activityLog.length - 1; i >= 0; i--) {
    const entry = activityLog[i];
    if (entry.type === "thinking" && hideThinking) continue;
    if (entry.type !== "text" && entry.type !== "thinking") continue;
    const isInLatestTurn = i >= currentTurnStartIdx;
    const isStreaming =
      isRunning &&
      isInLatestTurn &&
      (entry.type === "text" || (entry.type === "thinking" && !entry.complete));
    if (isStreaming) continue;
    markdownIndexes.push(i);
    if (markdownIndexes.length >= COMPLETED_MARKDOWN_RENDER_WINDOW) break;
  }
  const recentMarkdownIndexes = new Set(markdownIndexes);

  for (let i = 0; i < activityLog.length; i++) {
    if (skip.has(i)) continue;
    const entry = activityLog[i];

    if (
      entry.type === "tool-call-streaming" &&
      activityLog.some(
        (candidate, candidateIndex) =>
          candidateIndex > i &&
          ((candidate.type === "tool-use" && candidate.id === entry.id) ||
            (candidate.type === "tool-result" && candidate.toolUseId === entry.id)),
      )
    ) {
      continue;
    }

    // ── Tool-use + tool-result pairing ──
    if (entry.type === "tool-use" && "id" in entry) {
      const tu = entry as PiRpcActivityEntry & {
        id: string;
        name: string;
        input: unknown;
      };
      const resultIdx = activityLog.findIndex(
        (e, j) => j > i && e.type === "tool-result" && e.toolUseId === tu.id && !skip.has(j),
      );
      if (resultIdx !== -1) {
        skip.add(resultIdx);
        const tr = activityLog[resultIdx] as Extract<PiRpcActivityEntry, { type: "tool-result" }>;
        const isEditTool = tu.name === "edit";
        const isWriteTool = tu.name === "write";
        const isReadTool = isReadEquivalentTool(tu.name);
        const isBashTool = tu.name === "bash";
        const toolInput = tu.input as Record<string, unknown>;
        const toolFilePath = (toolInput?.file_path as string) ?? (toolInput?.path as string) ?? "";
        const toolDisplay = getToolDisplayInfo(tu.name, tu.input);
        const toolDetail =
          toolDisplay.detail || formatToolInput(tu.name, tu.input) || truncateJson(tu.input, 80);
        const resultMeta = tr.resultMeta ?? formatToolResultMeta(tr.content);
        const isEmptyPreviousWrite = isWriteTool && tr.diffPayload?.before === "";
        if (tu.name === "questionnaire") {
          const questionnairePayload = parseQuestionnairePayload(tu.input);
          const isConfirmation = questionnairePayload
            ? isConfirmationQuestionnaire(questionnairePayload)
            : false;
          const questionnaireLabel = isConfirmation ? "Confirmation" : "Questionnaire";
          const questionnaireMeta = questionnairePayload
            ? isConfirmation
              ? "confirm or comment"
              : `${questionnairePayload.questions.length} question${questionnairePayload.questions.length === 1 ? "" : "s"}`
            : resultMeta;
          rendered.push(
            <details
              key={i}
              open
              className={`pi-entry-collapsible pi-tool-entry ${toolDisplay.className}${tr.isError ? " pi-tool-error" : ""}`}
            >
              <summary className="pi-entry-summary pi-tool-summary">
                <span className="pi-tool-icon">❔</span>
                <strong>{questionnaireLabel}</strong>
                <span className="pi-tool-meta">{questionnaireMeta}</span>
              </summary>
              <div className="pi-entry-body pi-tool-body">
                <QuestionnaireToolWidget
                  input={tu.input}
                  resultContent={tr.content}
                  isError={tr.isError}
                  disabled={isRunning}
                  showHeader={false}
                  onSubmitAnswers={onSubmitQuestionnaireAnswers}
                />
              </div>
            </details>,
          );
          continue;
        }
        rendered.push(
          <LazyActivityDetails
            key={i}
            className={`pi-entry-collapsible pi-tool-entry ${toolDisplay.className}${tr.isError ? " pi-tool-error" : ""}`}
            summaryClassName="pi-entry-summary pi-tool-summary"
            lazy
            summary={
              <>
                <span className="pi-tool-icon">{toolDisplay.icon}</span>
                <strong>{toolDisplay.label}</strong>
                {toolDetail && (
                  <span className={`pi-tool-detail pi-tool-detail-${toolDisplay.detailKind}`}>
                    {toolDetail}
                  </span>
                )}
                <span className="pi-tool-meta">{tr.isError ? "error" : resultMeta}</span>
              </>
            }
          >
            <div className="pi-entry-body pi-tool-body">
              {isEmptyPreviousWrite && tr.diffPayload ? (
                <PiCodePreview content={tr.diffPayload.after} filePath={toolFilePath} />
              ) : (isEditTool || isWriteTool) && tu.input && tr.diffPayload ? (
                <PiStaticDiffViewer
                  input={tu.input}
                  filePath={toolFilePath}
                  diffPayload={tr.diffPayload}
                />
              ) : isWriteTool && tu.input ? (
                <PiCodePreview
                  content={(toolInput.content as string) || ""}
                  filePath={toolFilePath}
                />
              ) : isReadTool && toolFilePath ? (
                <PiReadFileReference filePath={toolFilePath} meta={resultMeta} />
              ) : isEditTool && tu.input ? (
                <PiStaticDiffViewer input={tu.input} filePath={toolFilePath} />
              ) : isBashTool ? (
                <div className="pi-bash-result">
                  {toolDetail && <pre className="pi-bash-command">$ {toolDetail}</pre>}
                  <div className="pi-tool-result-label">Result · {resultMeta}</div>
                  <pre className="pi-entry-pre">{tr.content}</pre>
                </div>
              ) : (
                <pre className="pi-entry-pre">{tr.content}</pre>
              )}
            </div>
          </LazyActivityDetails>,
        );
        continue;
      }
    }

    if (entry.type === "text") {
      const protocolParts = parseRepoHubQuestionnaireMessageParts(entry.delta);
      if (protocolParts) {
        const hasNonProtocolText = protocolParts.some(
          (part) => part.type === "text" && part.text.trim().length > 0,
        );
        const questionnaireParts = protocolParts.filter(
          (part): part is { type: "questionnaire"; payload: QuestionnairePayload } =>
            part.type === "questionnaire",
        );
        if (!hasNonProtocolText && questionnaireParts.length === 1) {
          rendered.push(
            renderQuestionnaireProtocolDetails({
              key: i,
              payload: questionnaireParts[0].payload,
              isRunning,
              onSubmitQuestionnaireAnswers,
            }),
          );
          continue;
        }

        rendered.push(
          <details key={i} open className="pi-entry-collapsible pi-entry-assistant">
            <summary className="pi-entry-summary">💬 Assistant</summary>
            {protocolParts.map((part, partIndex) => {
              if (part.type === "text") {
                const visibleText = part.text.trim();
                return visibleText ? (
                  <PiTextBody
                    key={`text-${partIndex}`}
                    text={visibleText}
                    renderMarkdown={recentMarkdownIndexes.has(i)}
                    onOpenMarkdownLink={onOpenMarkdownLink}
                  />
                ) : null;
              }
              return renderQuestionnaireProtocolDetails({
                key: `questionnaire-${partIndex}`,
                payload: part.payload,
                isRunning,
                onSubmitQuestionnaireAnswers,
              });
            })}
          </details>,
        );
        continue;
      }
    }

    // ── Hide thinking if setting enabled ──
    if (entry.type === "thinking" && hideThinking) continue;

    const isUser = entry.type === "user-input";
    const isInLatestTurn = i >= currentTurnStartIdx;

    // Keep current-turn text/thinking in raw <pre> mode for the whole turn.
    const isStreaming =
      isRunning &&
      isInLatestTurn &&
      (entry.type === "text" || (entry.type === "thinking" && !entry.complete));

    // Keep only the latest completed assistant/thinking messages open as
    // markdown. Older transcript bodies stay collapsed/lazy so history remains
    // available without mounting every large message into the WebView DOM.
    const isCompletedTextOrThinking =
      (entry.type === "text" || entry.type === "thinking") && !isStreaming;
    const collapse = isCompletedTextOrThinking
      ? !recentMarkdownIndexes.has(i)
      : !isUser && !isInLatestTurn && !recentVisibleNonUserIndexes.has(i) && !isStreaming;

    // ── Pending tool detection (only when session is running) ──
    const isPendingTool =
      isRunning &&
      entry.type === "tool-use" &&
      "id" in entry &&
      !activityLog.some((e, j) => j > i && e.type === "tool-result" && e.toolUseId === entry.id);

    rendered.push(
      <ActivityEntry
        key={i}
        entry={entry}
        isStreaming={isStreaming}
        collapsed={collapse}
        isPendingTool={isPendingTool}
        isRunning={isRunning}
        renderMarkdown={recentMarkdownIndexes.has(i)}
        onOpenMarkdownLink={onOpenMarkdownLink}
        onHydrateCompactEntry={onHydrateCompactEntry}
      />,
    );
  }
  return <>{rendered}</>;
}
