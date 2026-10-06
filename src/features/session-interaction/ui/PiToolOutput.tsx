import { useMemo } from "react";
import type { ToolLogOrigin } from "../../../shared/toolLogOrigin";
import { ToolLogText } from "./ToolLogText";
import { useSessionOutputFollow } from "../hooks/useSessionOutputFollow";
import { isReadEquivalentTool } from "../../../shared/pi";
import { sessionToolOutputPreview } from "../domain/sessionToolOutputPreview";

/** Shared output stays full unless its caller explicitly selects the Session policy. */
export function PiToolOutput({
  content,
  toolName,
  sessionPreview = false,
  origin,
  streaming = false,
}: {
  content: string;
  toolName?: string;
  sessionPreview?: boolean;
  origin?: ToolLogOrigin;
  streaming?: boolean;
}) {
  const eligible =
    sessionPreview &&
    toolName !== "write" &&
    toolName !== "edit" &&
    !isReadEquivalentTool(toolName);
  return eligible ? (
    <SessionToolOutput content={content} origin={origin} streaming={streaming} />
  ) : (
    <pre className="pi-entry-pre">
      <ToolLogText text={content} mode="output" origin={origin} streaming={streaming} />
    </pre>
  );
}

function SessionToolOutput({
  content,
  origin,
  streaming,
}: {
  content: string;
  origin?: ToolLogOrigin;
  streaming: boolean;
}) {
  const { preview, omittedLineCount } = useMemo(() => sessionToolOutputPreview(content), [content]);
  const { viewportRef, contentRef, handleScroll } = useSessionOutputFollow(
    preview,
    omittedLineCount,
  );
  // Keep the original terminators when no trimming was needed. Each span includes
  // its separator so selection/copy and pre.textContent remain ordinary output text.
  const lines = useMemo(() => preview.match(/[^\n]*\n|[^\n]+$/g) ?? [], [preview]);
  return (
    <>
      <div
        className="pi-session-tool-output"
        ref={viewportRef}
        onScroll={handleScroll}
        tabIndex={0}
        role="region"
        aria-label="Tool output"
      >
        <pre className="pi-entry-pre" ref={contentRef}>
          {lines.map((line, index) => (
            <span key={omittedLineCount + index} data-output-line={omittedLineCount + index}>
              <ToolLogText
                text={line}
                mode="output"
                origin={origin}
                streaming={streaming && index === lines.length - 1}
              />
            </span>
          ))}
        </pre>
      </div>
      {omittedLineCount > 0 && (
        <div className="pi-tool-output-omitted muted">
          {omittedLineCount} older {omittedLineCount === 1 ? "line" : "lines"} trimmed · Available
          output in AI Trace
        </div>
      )}
    </>
  );
}
