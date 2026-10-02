import { useMemo } from "react";
import { LiveLogText } from "./LiveLogText";
import { useSessionOutputFollow } from "../hooks/useSessionOutputFollow";
import { isReadEquivalentTool } from "../../../shared/pi";
import { sessionToolOutputPreview } from "../domain/sessionToolOutputPreview";

/** Shared output stays full unless its caller explicitly selects the Session policy. */
export function PiToolOutput({
  content,
  toolName,
  sessionPreview = false,
}: {
  content: string;
  toolName?: string;
  sessionPreview?: boolean;
}) {
  const eligible =
    sessionPreview &&
    toolName !== "write" &&
    toolName !== "edit" &&
    !isReadEquivalentTool(toolName);
  return eligible ? (
    <SessionToolOutput content={content} />
  ) : (
    <pre className="pi-entry-pre">
      {toolName === "write" || toolName === "edit" || isReadEquivalentTool(toolName) ? (
        content
      ) : (
        <LiveLogText text={content} />
      )}
    </pre>
  );
}

function SessionToolOutput({ content }: { content: string }) {
  const { preview, omittedLineCount } = useMemo(() => sessionToolOutputPreview(content), [content]);
  const { viewportRef, contentRef, handleScroll } = useSessionOutputFollow(
    preview,
    omittedLineCount,
  );
  // Keep the original terminators when no trimming was needed. Each span includes
  // its separator so selection/copy and pre.textContent remain ordinary output text.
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
          <LiveLogText text={preview} lineOffset={omittedLineCount} />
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
